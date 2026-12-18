// Run after core/build.mjs on Windows. The production PUI1 capacity stays at 4096.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

const koffi=createRequire(new URL('../../../runtime/package.json',import.meta.url))('koffi')
const length=count=>16+88*count

function targets(config){
  const base=new URL('build/'+config+'/',import.meta.url)
  const wasm=new WebAssembly.Instance(new WebAssembly.Module(readFileSync(new URL('scene.wasm',base)))).exports
  const lib=koffi.load(fileURLToPath(new URL('scene.dll',base)))
  const input=lib.func('void* pui_input(void)')(),output=lib.func('void* pui_output(void)')()
  return [
    {name:'wasm',layout:wasm.pui_layout,
      input:n=>Buffer.from(wasm.memory.buffer,wasm.pui_input(),n),
      output:n=>Buffer.from(wasm.memory.buffer,wasm.pui_output(),n)},
    {name:'dll',lib,layout:lib.func('int pui_layout(uint32_t)'),
      input:n=>Buffer.from(koffi.view(input,n)),output:n=>Buffer.from(koffi.view(output,n))},
  ]
}

// One horizontal row. All coordinates are exact binary fractions, so check
// every output byte against known geometry as well as the other target.
function row(count){
  const packet=Buffer.alloc(length(count)),expected=Buffer.alloc(16*count)
  packet.write('PUI1')
  packet.writeUInt32LE(count,4)
  packet.writeFloatLE((count-1)*1.25,8)
  packet.writeFloatLE(7,12)
  for(let i=0;i<count;i++){
    const p=length(i)
    packet.writeUInt32LE(i+1,p)
    packet.writeUInt32LE(i?0:0xffffffff,p+4)
    packet.writeUInt32LE(i?0:1,p+8)
    packet.writeFloatLE(1.25,p+16)
    packet.writeFloatLE(7,p+20)
    packet.writeFloatLE(-1,p+80)
    packet.writeFloatLE(-1,p+84)
    expected.writeFloatLE(i?(i-1)*1.25:0,i*16)
    expected.writeFloatLE(i?1.25:(count-1)*1.25,i*16+8)
    expected.writeFloatLE(7,i*16+12)
  }
  return {packet,expected}
}

for(const [config,counts] of [['control',[4096]],['extended',[4096,4097,16384]]]){
  const hosts=targets(config),limit=counts.at(-1)
  for(const count of counts){
    const {packet,expected}=row(count)
    let reference
    for(const host of hosts){
      const label=config+' '+host.name+' '+count
      // Probe with the header before using a large native buffer. An accidental
      // 4K build returns Capacity here instead of a short-frame error.
      host.input(16).set(packet.subarray(0,16))
      assert.equal(host.layout(16),1,label+' capacity probe')
      const input=host.input(packet.length)
      input.set(packet)
      assert.equal(host.layout(packet.length),0,label)
      const boxes=Buffer.from(host.output(expected.length))
      assert.ok(boxes.equals(expected),label+' incorrect geometry')
      if(reference)assert.ok(boxes.equals(reference),label+' Wasm/DLL discrepancy')
      reference=boxes
      if(count!==limit)continue
      function reject(size,code){
        assert.equal(host.layout(size),code,label+' length '+size)
        assert.ok(boxes.equals(host.output(boxes.length)),label+' rejection changed output')
      }
      // Change valid prefix geometry too, so a partial write before a late
      // rejection cannot silently reproduce the previous boxes.
      input.writeFloatLE(20,8)
      input.writeFloatLE(3,length(1)+16)
      // Never copy an oversized packet. Only claim the excess count or length.
      input.writeUInt32LE(limit+1,4)
      reject(packet.length,4)
      reject(length(limit+1),1)
      input.writeUInt32LE(limit,4)
      reject(packet.length+1,1)
      reject(packet.length-1,1)
      input.writeUInt32LE(1,length(limit-1))
      reject(packet.length,3)
      input.writeUInt32LE(limit,length(limit-1))
      input.writeFloatLE(NaN,packet.length-4)
      reject(packet.length,2)
      input.set(packet)
      assert.equal(host.layout(packet.length),0,label+' recovery')
      assert.ok(boxes.equals(host.output(boxes.length)),label+' recovery changed geometry')
    }
  }
  console.log(config,'PUI1 Wasm/DLL matched at',counts.join(', '),'nodes. Six atomic rejections and recovery per target.')
}
