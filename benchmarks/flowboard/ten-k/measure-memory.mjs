import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {readFile,writeFile} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import os from 'node:os'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {url,nativeCounters,webCounters} from './memory-host.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const common=['plain','filter','frosted','liquid','merged','bypass','release']
const nativeOnly=process.argv.includes('--native')
const backends=nativeOnly?['native']:['wgpu','rustgpu','native']
const output=nativeOnly?'native-memory.json':'memory-results.json'
const phases=key=>key==='native'?common:[...common,'near','all']
const fields=['privateMiB','workingSetMiB','dedicatedMiB','sharedMiB']
const median=a=>a.some(x=>!Number.isFinite(x))?null:a.toSorted((a,b)=>a-b)[a.length>>1]
const total=r=>r.atlasBytes+r.backingBytes+r.materialBytes+r.bufferBytes
const hash=async path=>createHash('sha256').update(await readFile(path)).digest('hex')
const timings={startupDelayMs:10000,settleMs:850,samples:3,intervalMs:500}

function verify(row,phase,mode){
  const {resources:r,readings,visible}=row
  assert.equal(phase,row.phase)
  const native=mode==='native'
  assert.equal(readings.length,timings.samples)
  for(const m of readings){
    assert.ok(m.privateMiB>0&&m.workingSetMiB>0)
    assert.ok(m.rendererPid>0&&m.gpuPid>0)
    if(native)assert.equal(m.gpuPid,m.rendererPid)
    else assert.notEqual(m.gpuPid,m.rendererPid)
    for(const k of fields)assert.ok(m[k]===null||Number.isFinite(m[k])&&m[k]>=0)
  }
  assert.deepEqual([r.width,r.height],native?[1080,660]:[1140,740])
  assert.equal(r.backingBytes,4*r.width*r.height)
  // Earlier archives and Web builds preallocate the atlas. A DX12 scene
  // without images only needs an initial 1x1 binding.
  assert.equal(r.atlasBytes,native&&r.atlasEntries===0&&row.allocator!==undefined?4:2048*1024*4)
  assert.equal(r.materialBytes,['plain','release'].includes(phase)?0:2*r.backingBytes)
  assert.equal(r.materialCount,['plain','bypass','release'].includes(phase)?0:!native&&['liquid','filter','frosted'].includes(phase)?2:1)
  assert.ok(r.bufferBytes>0)
  if(!native){
    assert.ok(r.wasmBytes>0)
    assert.equal(visible,phase==='near'?35:phase==='all'?10000:0)
  }
}

async function sequence(key,step,counters){
  const data=[]
  for(const phase of phases(key)){
    const result=await step(phase)
    const readings=[]
    await delay(timings.settleMs)
    for(let i=0;i<timings.samples;i++){
      if(i)await delay(timings.intervalMs)
      readings.push(await counters.sample())
    }
    const row={phase,...result,readings}
    verify(row,phase,key)
    data.push(row)
  }
  return data
}

async function web(key){
  const browser=await launch()
  let counters
  try{
    const page=await browser.newPage({viewport:{width:1640,height:1010},deviceScaleFactor:1,offline:true})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(url.href+'?mode='+key+'&plain')
    await page.waitForFunction(()=>window.materialLab?.ready||window.materialLab?.error)
    const backend=await page.evaluate(()=>materialLab.error||materialLab.backend)
    assert.equal(backend,key==='wgpu'?'BrowserWebGpu':'WebGL2')
    counters=await webCounters(browser,page)
    // Chromium may release temporary startup allocations several seconds
    // after the first frame. Keep the first reading outside the steady table.
    const startup=await counters.sample()
    await delay(timings.startupDelayMs)
    const data=await sequence(key,phase=>page.evaluate(phase=>{
      const resources=materialLab.step(phase)
      return {resources,visible:materialLab.visible}
    },phase),counters)
    assert.deepEqual(errors,[])
    return {key,backend,browser:browser.version(),data,startup}
  }finally{
    await counters?.dispose()
    await browser.close()
  }
}
async function native(){
  const child=spawn('./build/nuo-materials.exe',['--memory'],{windowsHide:true,stdio:['pipe','pipe','inherit']})
  const done=once(child,'close')
  let counters
  try{
    const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
    const next=async()=>{
      const line=await lines.next()
      assert.ok(!line.done,'Unexpected end of DX12 measurement')
      return JSON.parse(line.value)
    }
    const {phase,pid,adapter,backend}=await next()
    assert.deepEqual([phase,pid,backend],['ready',child.pid,'Dx12'])
    counters=nativeCounters(pid)
    const startup=counters.sample()
    await delay(timings.startupDelayMs)
    const data=await sequence('native',async phase=>{
      child.stdin.write(phase+'\n')
      const item=await next()
      assert.equal(item.phase,phase)
      return {resources:item.resources,allocator:item.allocator}
    },counters)
    return {key:'native',adapter,backend,data,startup}
  }finally{
    counters?.dispose()
    child.stdin.end('quit\n')
    assert.equal((await done)[0],0)
  }
}

function summarize(report){
  const summary={}
  assert.equal(report.runs.length,report.rounds*backends.length)
  for(const key of backends){
    const group=report.runs.filter(run=>run.key===key)
    assert.equal(group.length,report.rounds)
    for(const run of group){
      assert.ok(run.startup.privateMiB>0)
      assert.equal(run.data.length,phases(key).length)
      const first=run.data[0].readings[0]
      assert.equal(run.startup.rendererPid,first.rendererPid)
      assert.equal(run.startup.gpuPid,first.gpuPid)
      for(const {readings} of run.data)for(const m of readings)
        assert.deepEqual([m.rendererPid,m.gpuPid],[first.rendererPid,first.gpuPid])
    }
    const table=summary[key]={}
    for(const [i,phase] of phases(key).entries()){
      const rows=group.map(r=>r.data[i])
      const row=table[phase]={}
      rows.forEach(item=>verify(item,phase,key))
      for(const k of fields)row[k]=median(rows.map(r=>median(r.readings.map(m=>m[k]))))
      row.ownedMiB=median(rows.map(r=>total(r.resources)/1048576))
      row.materialMiB=median(rows.map(r=>r.resources.materialBytes/1048576))
    }
  }
  return summary
}

if(process.argv.includes('--verify')){
  const report=JSON.parse(await readFile(output))
  assert.equal(report.rounds,3)
  assert.deepEqual(report.summary,summarize(report))
  console.log('Verified',report.runs.length,'isolated processes and',report.runs.flatMap(r=>r.data.flatMap(x=>x.readings)).length,'samples')
}else{
  const started=new Date()
  const report={date:started.toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'}),started:started.toISOString(),
    rounds:3,timings,os:os.release(),cpu:os.cpus()[0].model,
    web:nativeOnly?undefined:await hash(url),native:await hash('build/nuo-materials.exe'),runs:[]}
  for(let i=0;i<report.rounds;i++)for(let j=0;j<backends.length;j++){
    const key=backends[(i+j)%backends.length]
    const run=key==='native'?await native():await web(key)
    if(run.adapter)report.adapter=run.adapter
    report.runs.push({...run,round:i+1})
    await writeFile('build/memory-progress.json',JSON.stringify(report))
    console.log('Round',i+1,key,run.data.map(d=>[d.phase,...fields.map(k=>median(d.readings.map(s=>s[k]))?.toFixed(1))]))
  }
  report.summary=summarize(report)
  report.finished=new Date().toISOString()
  await writeFile(output,JSON.stringify(report,null,2)+'\n')
}
