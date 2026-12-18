import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const results=JSON.parse(await readFile('gpu-results.json','utf8'))
const checks=JSON.parse(await readFile('build/checks.json','utf8'))
const controls=JSON.parse(await readFile('build/controls.json','utf8'))
assert.deepEqual(controls.inputs,results.inputs)
assert.ok(controls.recovery)
assert.equal(controls.scenarios.length,4)
const modes=['cpui','skcpu','skgpu','rustgpu']
const steps=['first','short','overlap','reverse','dragged','released','isolated','corner']
const median=xs=>{const a=xs.toSorted((a,b)=>a-b);return (a[(a.length-1)>>1]+a[a.length>>1])/2}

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
for(const [name,key] of [['cpui','cpui'],['sk','canvasKit'],['rustgpu','rustgpu']]){
  const data=await readFile('build/'+name+'.wasm')
  const sha=createHash('sha256').update(data).digest('hex')
  assert.equal(sha,results.inputs[key])
  metadata[key]={bytes:data.length,initialMiB:initialPages(data)/16}
}
assert.equal(checks.browser,results.browser)
assert.deepEqual(results.modes,modes)
assert.equal(results.steps,24)
assert.equal(results.repeats,3)
assert.deepEqual(results.order,[[0,1,3,2],[1,2,0,3],[2,3,1,0],[3,0,2,1]])
assert.equal(checks.checks.length,16)
assert.equal(checks.incremental.length,64)
assert.equal(results.runs.length,32)
for(const all of [false,true]){
  const both=controls.scenarios.filter(s=>s.all===all)
  const local=both.find(s=>s.incremental),complete=both.find(s=>!s.incremental)
  assert.equal(complete.total,complete.painted)
  assert.ok(local.painted<complete.painted&&local.uploadedBytes<complete.uploadedBytes)
  const summary=results.summary[all?'all':'viewport']
  const geometry=checks.checks.find(c=>c.all===all&&c.mode==='cpui'&&!c.incremental).coords
  assert.deepEqual(geometry.map(p=>p[2]),[3,3,3,3,0,0])
  const total=geometry[0][3]
  assert.ok(Number.isInteger(total)&&total>0)
  assert.ok(geometry.every(([x,y,,n])=>Number.isFinite(x)&&Number.isFinite(y)&&n===total))
  for(const mode of modes){
    const pair=checks.checks.filter(c=>c.all===all&&c.mode===mode)
    assert.equal(pair.length,2)
    const full=pair.find(c=>c.incremental===false),dirty=pair.find(c=>c.incremental===true)
    if(mode==='rustgpu')for(const {observed} of pair){
      assert.ok(observed.draws>0&&observed.draws===observed.blits)
      assert.equal(observed.readbacks,0)
      assert.deepEqual(observed.errors,[])
    }
    assert.deepEqual(full.coords,geometry)
    assert.deepEqual(dirty.coords,geometry)
    assert.deepEqual(full.hashes,dirty.hashes)
    assert.deepEqual(Object.keys(full.hashes).sort(),steps.toSorted())
    const pixels=checks.incremental.filter(c=>c.all===all&&c.mode===mode)
    assert.deepEqual(pixels.map(c=>c.step).sort(),steps.toSorted())
    for(const {step,pixels:changed,mean,max} of pixels){
      assert.match(full.hashes[step],/^[a-f0-9]{64}$/)
      assert.deepEqual([changed,mean,max],[0,0,0],mode+' '+step)
    }
    const rows=results.runs.filter(r=>r.all===all&&r.mode===mode)
    assert.deepEqual(rows.map(r=>r.index),[1,2,3,4])
    for(const r of rows){
      assert.equal(r.total,total)
      assert.equal(r.warm.pid,r.end.pid)
      assert.equal(r.cpu,r.cpuEnd-r.cpuStart)
      assert.ok(r.cpu>0&&r.warm.privateMiB>0)
      for(const values of [r.elapsed,r.draw,r.painted]){
        assert.equal(values.length,72)
        assert.ok(values.every(n=>Number.isFinite(n)&&n>=0))
      }
      assert.ok(r.painted.every(n=>Number.isInteger(n)&&n>0&&n<total))
      if(mode==='rustgpu'){
        assert.ok(r.draws.every(n=>n===1))
        assert.ok(r.uploadedBytes.every((n,i)=>n===r.instances[i]*64))
      }
    }
    if(mode==='rustgpu')for(const key of ['draws','instances','uploadedBytes']){
      for(const r of rows){
        assert.equal(r[key].length,72)
        assert.ok(r[key].every(n=>Number.isSafeInteger(n)&&n>0),'Invalid Rust GPU '+key)
      }
      assert.equal(summary[mode][key],median(rows.map(r=>median(r[key]))))
    }
    assert.equal(summary[mode].n,288)
  }
}
console.log('32 drags, 2304 moves, 64 full vs incremental pixel checks',metadata)
await writeFile('gpu-checks.json',JSON.stringify({...metadata,controls,...checks},null,2)+'\n')
