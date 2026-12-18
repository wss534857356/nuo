import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const results=JSON.parse(await readFile('results.json','utf8'))
const checks=JSON.parse(await readFile('build/checks.json','utf8'))

// Read the declared minimum from each module's memory section. This counts
// Wasm pages (64 KiB), not the OS's private or resident memory.
function initialPages(bytes){
  let pos=8
  function uleb(){
    let n=0,shift=0,b
    do{
      assert.ok(pos<bytes.length&&shift<35)
      b=bytes[pos++]
      n+=(b&127)*2**shift
      shift+=7
    }while(b&128)
    return n
  }
  assert.equal(bytes.readUInt32LE(0),0x6d736100)
  while(pos<bytes.length){
    const id=uleb(),length=uleb()
    if(id===5){
      assert.equal(uleb(),1)
      assert.ok(uleb()<2)
      return uleb()
    }
    pos+=length
  }
  throw Error('No defined memory section')
}
const metadata={}
for(const [name,key] of [['cpui','cpui'],['sk','canvasKit']]){
  const data=await readFile('build/'+name+'.wasm')
  const sha=createHash('sha256').update(data).digest('hex')
  assert.equal(sha,results.inputs[key])
  metadata[key]={bytes:data.length,initialMiB:initialPages(data)/16}
}
assert.equal(checks.browser,results.browser)
assert.equal(checks.incremental.length,48)
assert.ok(checks.incremental.every(step=>step.pixels===0))
assert.equal(results.runs.length,32)
for(const all of [false,true]){
  const summary=results.summary[all?'all':'viewport']
  const totals=new Set()
  for(const mode of results.modes){
    const rows=results.runs.filter(r=>r.all===all&&r.mode===mode)
    assert.deepEqual(rows.map(r=>r.index),[1,2,3,4])
    for(const r of rows){
      totals.add(r.total)
      assert.equal(r.warm.pid,r.end.pid)
      assert.equal(r.cpu,r.cpuEnd-r.cpuStart)
      assert.ok(r.cpu>0&&r.warm.privateMiB>0)
      assert.equal(r.elapsed.length,72)
      assert.ok(r.painted.every(n=>n>0&&n<r.total))
    }
    assert.equal(summary[mode].n,288)
  }
  assert.equal(totals.size,1)
}
console.log('32 drags, 2304 moves, 48 full vs incremental pixel checks',metadata)
await writeFile('checks.json',JSON.stringify({...metadata,...checks},null,2)+'\n')
