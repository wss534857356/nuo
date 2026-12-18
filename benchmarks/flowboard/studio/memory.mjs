// Compare the first complete 200-card overview. Both windows stay hidden.
// node memory.mjs             writes memory-results.json
// node memory.mjs --verify    replays the checks without local binaries
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import os from 'node:os'
import {resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {values:{verify}}=parseArgs({options:{verify:{type:'boolean'}}})
const result='memory-results.json'
const folder=resolve('../cpui/build')
const files={
  studio:resolve('../../../runtime/nuo-renderer/studio/build/nuo-studio.exe'),
  renderer:resolve(folder,'nuo-flowboard.exe'),
  host:resolve(folder,'windows.cjs'),
  font:resolve(folder,'Board.ttf'),
  glyphs:resolve(folder,'glyphs.wasm'),
  bindings:resolve(folder,'glyphs.cjs'),
}
const schedule=['nodeRust','studio','studio','nodeRust','nodeRust','studio']
const timings={settleMs:3000,samples:3,intervalMs:500}
const overview=resolve('build/measure')

async function fingerprints(){
  const hashes={}
  for(const [key,path] of Object.entries(files)){
    hashes[key]=createHash('sha256').update(await readFile(path)).digest('hex')
  }
  return hashes
}

async function measure(key,nativeCounters){
  const legacy=key==='nodeRust'
  const child=spawn(legacy?process.execPath:files.studio,legacy?
    [files.host,'--all','--verify',overview,'--measure']:['--memory'],{
    windowsHide:true,timeout:60000,stdio:['pipe','pipe','inherit'],
  })
  let fault,renderer,node
  child.on('error',e=>{fault=e})
  child.stdin.on('error',e=>{fault=e})
  const done=new Promise(resolve=>child.once('close',resolve))
  try{
    const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]()
    async function read(){
      const line=await lines.next()
      assert.ok(!line.done,key+' closed before acknowledging the full board')
      return JSON.parse(line.value)
    }
    const ready=await read()
    const frame=legacy?await read():null
    const rendererPid=legacy?frame.pid:ready.pid
    const hostPid=child.pid
    assert.equal(ready.backend,'Dx12')
    assert.ok(Number.isInteger(rendererPid)&&rendererPid>0)
    if(!legacy)assert.equal(rendererPid,hostPid)
    renderer=nativeCounters(rendererPid)
    if(legacy)node=nativeCounters(hostPid)
    await delay(timings.settleMs)
    const samples=[]
    for(let i=0;i<timings.samples;i++){
      if(i)await delay(timings.intervalMs)
      assert.equal(child.exitCode,null)
      samples.push({renderer:renderer.sample(),node:node?.sample()??null})
    }
    return {key,hostPid,ready,frame,samples}
  }finally{
    renderer?.dispose()
    node?.dispose()
    // Flowboard waits on a line before its own graceful close. Studio reads
    // commands directly. Neither path allocates a screenshot readback buffer.
    child.stdin.end(legacy?'\n':'quit\n')
    const exitCode=await done
    if(fault)throw fault
    assert.equal(exitCode,0,key+' failed or timed out')
  }
}

function checkProcess(row,pid){
  assert.ok(Number.isInteger(pid)&&pid>0)
  assert.equal(row.rendererPid,pid)
  assert.equal(row.gpuPid,pid)
  for(const k of ['privateMiB','workingSetMiB'])assert.ok(Number.isFinite(row[k])&&row[k]>0)
  for(const k of ['dedicatedMiB','sharedMiB']){
    assert.ok(row[k]===null||Number.isFinite(row[k])&&row[k]>=0)
  }
}

function summarize({runs,inputs,timings:config}){
  assert.deepEqual(config,timings)
  assert.deepEqual(runs.map(r=>r.key),schedule)
  for(const k of Object.keys(files))assert.match(inputs[k],/^[a-f0-9]{64}$/)
  assert.notEqual(inputs.studio,inputs.renderer)
  const adapter=runs[0].ready.adapter
  assert.ok(typeof adapter==='string'&&adapter.length>0)
  for(const {key,hostPid,ready,frame,samples} of runs){
    assert.equal(ready.backend,'Dx12')
    assert.equal(ready.adapter,adapter)
    if(key==='nodeRust'){
      assert.deepEqual(ready,runs[0].ready)
      assert.deepEqual([ready.type,ready.width,ready.height],['ready',4160,1760])
      assert.equal(ready.inputs.font,inputs.font)
      assert.equal(ready.inputs.glyphs,inputs.glyphs)
      assert.deepEqual([frame.type,frame.cards],['measure',200])
      assert.notEqual(frame.pid,hostPid)
      assert.ok(frame.paint.draws>0&&frame.paint.painted>=1600)
      assert.equal(frame.paint.painted,frame.paint.total)
      assert.deepEqual(frame.paint,runs[0].frame.paint)
    }else{
      assert.equal(frame,null)
      const {page,resources:r}=ready
      assert.deepEqual([ready.pid,ready.tab,page.cards,page.visible,page.edges],[hostPid,0,200,200,3])
      assert.deepEqual(page,runs[1].ready.page)
      assert.deepEqual([r.width,r.height,r.backingBytes],[1140,740,1140*740*4])
      assert.ok(r.atlasEntries>0&&r.atlasBytes>0&&r.bufferBytes>0)
      assert.deepEqual(r,runs[1].ready.resources)
    }
    assert.equal(samples.length,timings.samples)
    for(const sample of samples){
      checkProcess(sample.renderer,frame?.pid??hostPid)
      if(frame)checkProcess(sample.node,hostPid)
      else assert.equal(sample.node,null)
    }
  }
  // Take a median per run before taking the median across three runs. Add
  // simultaneous private commit values only. Working sets can share pages.
  const mid=a=>a.every(Number.isFinite)?a.toSorted((x,y)=>x-y)[1]:null
  const summary={}
  for(const key of ['nodeRust','studio']){
    const group=runs.filter(r=>r.key===key)
    const median=get=>mid(group.map(r=>mid(r.samples.map(get))))
    summary[key]={
      combinedPrivateMiB:median(s=>s.renderer.privateMiB+(s.node?.privateMiB??0)),
      rendererPrivateMiB:median(s=>s.renderer.privateMiB),
      rendererWorkingSetMiB:median(s=>s.renderer.workingSetMiB),
      nodePrivateMiB:median(s=>s.node?.privateMiB),
      nodeWorkingSetMiB:median(s=>s.node?.workingSetMiB),
      dedicatedMiB:median(s=>s.renderer.dedicatedMiB),
      sharedMiB:median(s=>s.renderer.sharedMiB),
    }
  }
  return summary
}

if(verify){
  const data=JSON.parse(await readFile(result,'utf8'))
  assert.deepEqual(summarize(data),data.summary)
  console.log('Verified 3 paired rounds, 6 launches, 18 snapshots, 27 process samples')
  console.table(data.summary)
}else{
  const {nativeCounters}=await import('../ten-k/memory-host.mjs')
  await mkdir(overview,{recursive:true})
  const data={started:new Date().toISOString(),os:os.release(),cpu:os.cpus()[0].model,
    node:process.version,inputs:await fingerprints(),timings,runs:[]}
  for(const key of schedule){
    const run=await measure(key,nativeCounters)
    data.runs.push(run)
    console.log(data.runs.length+'/'+schedule.length,key,run.ready.adapter)
  }
  assert.deepEqual(await fingerprints(),data.inputs,'Benchmark inputs changed during the run')
  data.summary=summarize(data)
  data.finished=new Date().toISOString()
  await writeFile(result,JSON.stringify(data,null,2)+'\n')
  console.table(data.summary)
}
