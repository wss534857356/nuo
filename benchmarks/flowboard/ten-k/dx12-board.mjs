// Actual first all-cards commit, including glyph uploads, with no GPU readback.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {copyFile,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join,resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {nativeCounters} from './memory-host.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const folder=resolve('../cpui/build')
const digest=async f=>createHash('sha256').update(await readFile(f)).digest('hex')
const order=['before','after','after','before','before','after']
const reportFile='dx12-board.json'

async function measure(key,dir){
  const host=spawn(process.execPath,[join(dir,'windows.cjs'),'--all','--verify',dir,'--measure'],{
    windowsHide:true,stdio:['pipe','pipe','inherit']
  })
  const done=once(host,'close')
  let renderer,node
  try{
    const lines=createInterface({input:host.stdout})[Symbol.asyncIterator]()
    const ready=JSON.parse((await lines.next()).value)
    assert.equal(ready.backend,'Dx12')
    const frame=JSON.parse((await lines.next()).value)
    assert.equal(frame.type,'measure')
    assert.equal(frame.cards,200)
    assert.ok(frame.paint.painted>=1600)
    renderer=nativeCounters(frame.pid)
    node=nativeCounters(host.pid)
    await delay(3000)
    const samples=[]
    for(let i=0;i<3;i++){
      if(i)await delay(500)
      samples.push({renderer:renderer.sample(),node:node.sample()})
    }
    return {key,ready,frame,samples}
  }finally{
    renderer?.dispose()
    node?.dispose()
    host.stdin.end('\n')
    assert.equal((await done)[0],0)
  }
}

function summary(runs){
  assert.deepEqual(runs.map(r=>r.key),order)
  for(const r of runs){
    assert.deepEqual(r.ready,runs[0].ready)
    assert.deepEqual(r.frame.paint,runs[0].frame.paint)
    assert.equal(r.frame.cards,200)
    assert.equal(r.samples.length,3)
    for(const s of r.samples){
      assert.equal(s.renderer.rendererPid,r.frame.pid)
      assert.notEqual(s.node.rendererPid,r.frame.pid)
      assert.ok(s.renderer.privateMiB>0&&s.node.privateMiB>0)
    }
  }
  const mid=a=>a.every(Number.isFinite)?a.toSorted((a,b)=>a-b)[1]:null
  const table={}
  for(const key of ['before','after']){
    const median=fn=>mid(runs.filter(r=>r.key===key).map(r=>mid(r.samples.map(fn))))
    table[key]={
      rendererPrivateMiB:median(s=>s.renderer.privateMiB),nodePrivateMiB:median(s=>s.node.privateMiB),
      combinedPrivateMiB:median(s=>s.renderer.privateMiB+s.node.privateMiB),
      rendererWorkingSetMiB:median(s=>s.renderer.workingSetMiB),
      dedicatedMiB:median(s=>s.renderer.dedicatedMiB),sharedMiB:median(s=>s.renderer.sharedMiB)
    }
  }
  return table
}
if(process.argv.includes('--verify')){
  const data=JSON.parse(await readFile(reportFile))
  assert.deepEqual(summary(data.runs),data.summary)
  console.log(data.summary)
}else{
  const before=resolve(process.argv[2]||'build/board-baseline.exe')
  const after=join(folder,'nuo-flowboard.exe')
  const report={started:new Date().toISOString(),before:await digest(before),after:await digest(after),runs:[]}
  assert.notEqual(report.before,report.after)
  await mkdir('build',{recursive:true})
  // Use a separate bundle directory; never replace a user's running binary.
  const dir=await mkdtemp(resolve('build/board-sample-'))
  for(const f of ['windows.cjs','Board.ttf','glyphs.wasm','glyphs.cjs'])await copyFile(join(folder,f),join(dir,f))
  for(const key of order){
    await copyFile(key==='before'?before:after,join(dir,'nuo-flowboard.exe'))
    const run=await measure(key,dir)
    report.runs.push(run)
    console.log(key,run.samples[1].renderer.privateMiB,run.samples[1].renderer.dedicatedMiB)
  }
  report.summary=summary(report.runs)
  report.finished=new Date().toISOString()
  await writeFile(reportFile,JSON.stringify(report,null,2)+'\n')
  console.log(report.summary)
}
