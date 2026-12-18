// Controlled, native-only ablation. Build with the dx12-probe feature.
// No readbacks or screenshot capture during process or timing samples.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {readFile,writeFile} from 'node:fs/promises'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import os from 'node:os'
import {nativeCounters} from './memory-host.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const exe='./build/nuo-dx12-probe.exe'
const keys=['legacy','blocks','bindings','balanced','small','default']
const startup=['window','adapter','device','surface','renderer','ready']
const commands=['plain','merged','release','motion']
const phases=[...startup,...commands]
const rounds=3
const schedule=Array.from({length:rounds},(_,i)=>keys.map((_,j)=>keys[(j+2*i)%keys.length])).flat()
const median=values=>values.every(Number.isFinite)?values.toSorted((a,b)=>a-b)[values.length>>1]:null
const MiB=1048576
const hash=data=>createHash('sha256').update(data).digest('hex')
const output='dx12-profile.json'

async function measure(profile){
  const child=spawn(exe,['--memory'],{
    windowsHide:true,stdio:['pipe','pipe','inherit'],
    env:{...process.env,NUO_DX12_PROFILE:profile,NUO_DX12_TRACE:'1'}
  })
  const exit=once(child,'close')
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  let meter
  try{
    meter=nativeCounters(child.pid)
    const stages={}
    for(const phase of phases){
      if(commands.includes(phase))child.stdin.write(phase+'\n')
      const {value,done}=await lines.next()
      assert.ok(!done,'DX12 probe exited before '+phase)
      const msg=JSON.parse(value)
      assert.equal(msg.phase,phase)
      await delay(phase==='merged'?450:180)
      const sample=meter.sample()
      stages[phase]={...msg,sample}
      if(startup.includes(phase)&&phase!=='ready')child.stdin.write('\n')
    }
    return {profile,stages}
  }finally{
    child.stdin.end('quit\n')
    meter?.dispose()
    assert.equal((await exit)[0],0)
  }
}

function verify({profile,stages:s},key){
  assert.equal(profile,key)
  assert.deepEqual(Object.keys(s),phases)
  assert.equal(s.ready.backend,'Dx12')
  assert.ok(s.ready.adapter)
  for(const phase of phases){
    const {sample,allocator:a}=s[phase]
    assert.equal(sample.rendererPid,s.ready.pid)
    assert.equal(sample.gpuPid,s.ready.pid)
    assert.ok(sample.privateMiB>0&&sample.workingSetMiB>0)
    if(a){
      assert.equal(a.reservedBytes,a.blocks.reduce((n,x)=>n+x,0))
      assert.ok(a.allocatedBytes<=a.reservedBytes)
      assert.equal(a.bindingLimit,['legacy','blocks'].includes(key)?1000000:4096)
    }
  }
  for(const name of commands){
    const r=s[name].resources
    assert.deepEqual([r.width,r.height,r.atlasEntries],[1080,660,0])
    assert.equal(r.atlasBytes,['small','default'].includes(key)?4:8*MiB)
    assert.equal(r.materialBytes,['merged','motion'].includes(name)?1080*660*8:0)
  }
  assert.deepEqual(s.plain.resources,s.release.resources)
  assert.deepEqual(s.merged.resources,s.motion.resources)
  assert.equal(s.motion.submitUs.length,60)
  assert.ok(s.motion.submitUs.every(t=>Number.isFinite(t)&&t>=0))
  assert.ok(s.motion.elapsedUs>=s.motion.submitUs.reduce((sum,t)=>sum+t,0)-1)
}

function summarize(runs){
  assert.equal(runs.length,schedule.length)
  runs.forEach((run,i)=>verify(run,schedule[i]))
  assert.equal(new Set(runs.map(r=>r.stages.ready.adapter)).size,1)
  const out={}
  for(const key of keys){
    const rows=runs.filter(r=>r.profile===key).map(r=>r.stages)
    const mid=fn=>median(rows.map(fn))
    const times=rows.flatMap(s=>s.motion.submitUs).sort((a,b)=>a-b)
    const stages={}
    for(const phase of phases){
      const at=fn=>mid(s=>fn(s[phase]))
      stages[phase]={
        privateMiB:at(r=>r.sample.privateMiB),workingSetMiB:at(r=>r.sample.workingSetMiB),
        dedicatedMiB:at(r=>r.sample.dedicatedMiB),sharedMiB:at(r=>r.sample.sharedMiB),
        allocatedMiB:at(r=>r.allocator?.allocatedBytes/MiB),
        reservedMiB:at(r=>r.allocator?.reservedBytes/MiB),
      }
    }
    out[key]={stages,submitMs:mid(s=>median(s.motion.submitUs))/1000,
      submitP95Ms:times[Math.ceil(.95*times.length)-1]/1000,elapsedMs:mid(s=>s.motion.elapsedUs)/1000}
  }
  return out
}

if(process.argv.includes('--verify')){
  const report=JSON.parse(await readFile(output))
  assert.deepEqual(report.summary,summarize(report.runs))
  console.log('Verified',report.runs.length,'native processes and',report.runs.length*60,'lens moves')
}else{
  const report={started:new Date().toISOString(),os:os.release(),cpu:os.cpus()[0].model,
    executable:hash(await readFile(exe)),runs:[]}
  for(const key of schedule){
    const run=await measure(key)
    verify(run,key)
    report.runs.push(run)
    const {sample,allocator}=run.stages.merged
    console.log(report.runs.length+'/'+schedule.length,key,sample.privateMiB,sample.dedicatedMiB,allocator?.reservedBytes/MiB)
    await writeFile('build/dx12-progress.json',JSON.stringify(report))
  }
  report.summary=summarize(report.runs)
  report.finished=new Date().toISOString()
  await writeFile(output,JSON.stringify(report,null,2)+'\n')
}
