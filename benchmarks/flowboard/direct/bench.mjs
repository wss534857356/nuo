import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import os from 'node:os'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const smoke=process.argv.includes('--smoke')
const software=process.argv.includes('--cpu')
const modes=['main','commands','bitmap','direct']
const order=[[0,1,3,2],[1,2,0,3],[2,3,1,0],[3,0,2,1]]
const viewport={width:1440,height:900}
const runs=[]
const report={date:new Date().toISOString(),cpu:os.cpus()[0].model,viewport,order,runs}
const median=ns=>{const a=ns.toSorted((a,b)=>a-b);return (a[(a.length-1)>>1]+a[a.length>>1])/2}
const p95=ns=>ns.toSorted((a,b)=>a-b)[Math.ceil(ns.length*.95)-1]
const round=x=>+x.toFixed(3)
const entry=new URL('build/index.html',import.meta.url)
function verifyRoute(t){
  assert.equal(t.error,undefined)
  const totals=t.frames+t.patches+t.bitmaps+t.direct
  assert.equal(totals,t.last.revision)
  assert.equal(t.mode==='commands'?t.frames+t.patches:t.mode==='bitmap'?t.bitmaps:t.direct,totals)
  assert.equal(t.last.cards,200)
  assert.equal(t.last.edges,3)
}
async function sample(page,mode,all,index,task,incremental){
  const start=await page.evaluate(()=>window.experiment)
  verifyRoute(start)
  assert.equal(start.mode,mode)
  assert.equal(start.incremental,incremental)
  assert.equal(start.width,all?4160:1140)
  report.inputs??=start.inputs
  assert.deepEqual(start.inputs,report.inputs)
  report.backend??=start.last.backend
  assert.equal(report.backend,start.last.backend)
  const r=await page.locator('canvas').boundingBox()
  const point=(x,y)=>[r.x+r.width*(start.ox+x*start.scale)/1140,r.y+r.height*(start.oy+y*start.scale)/740]
  const [x,y]=point(start.last.x,start.last.y)
  const undo=point(start.width-177,37)
  const mouse=page.mouse
  async function wait(){
    await page.waitForFunction(()=>experiment.error||experiment.last.seq===experiment.sent)
    const e=await page.evaluate(()=>experiment.events.at(-1))
    assert.ok(e?.stats,'missing event '+JSON.stringify(e))
    return e
  }
  async function drag(n,continuous=false){
    await mouse.move(x,y)
    const taskStart=await task()
    await mouse.down()
    const down=await wait()
    assert.equal(down.phase,'down')
    const afterDown=await task()
    for(let i=1;i<=n;i++){
      await mouse.move(x+2*i,y+9*Math.sin(i/3))
      if(!continuous)await wait()
    }
    if(continuous)await wait()
    const afterMoves=await task()
    await mouse.up()
    const up=await wait()
    const taskEnd=await task()
    const t=await page.evaluate(()=>experiment)
    verifyRoute(t)
    const events=t.events.slice(down.seq-1,up.seq)
    const points=events.slice(1,-1).filter(e=>e.stats)
    assert.equal(events.length,n+2)
    if(!continuous)assert.equal(points.length,n)
    assert.ok(points.length)
    for(const e of points){
      assert.ok(e.stats.patch)
      const {dirty,painted,total}=e.stats.paint
      assert.equal(!!dirty,incremental)
      assert.ok(painted>0)
      assert.equal(painted<total,incremental)
      assert.equal(e.stats.changed,3)
      assert.equal(e.stats.layouts,down.stats.layouts)
      assert.ok(Math.abs(e.stats.x-start.last.x-(e.x-down.x))<.1&&Math.abs(e.stats.y-start.last.y-(e.y-down.y))<.1)
    }
    assert.equal(up.stats.moves-down.stats.moves,points.length)
    assert.ok(up.stats.layouts>down.stats.layouts)
    assert.ok(Math.abs(up.stats.x-points.at(-1).stats.x)<.1 && Math.abs(up.stats.y-points.at(-1).stats.y)<.1)
    assert.equal(up.phase,'up')
    await mouse.click(...undo)
    const reset=await wait()
    assert.ok(Math.abs(reset.stats.x-start.last.x)<.1&&Math.abs(reset.stats.y-start.last.y)<.1)
    const timings=points.map(e=>round(e.elapsed))
    const area=points.map(({stats:{paint:{dirty}}})=>dirty?
      round(100*(dirty[2]-dirty[0])*(dirty[3]-dirty[1])/(1140*740)):100)
    return {down:round(down.elapsed),move:round(median(timings)),up:round(up.elapsed),n,submitted:points.length,
      area,painted:points.map(e=>e.stats.paint.painted),total:points[0].stats.paint.total,
      elapsed:timings,draw:points.map(e=>round(e.stats.draw)),
      mainTask:{down:round(afterDown-taskStart),moves:round(afterMoves-afterDown),up:round(taskEnd-afterMoves)}}
  }
  await drag(3)
  const measured=await drag(smoke?4:16)
  const stream=await drag(smoke?6:24,true)
  const trace=await page.evaluate(()=>experiment)
  verifyRoute(trace)
  const {frames,patches,bitmaps,direct,coalesced,last}=trace
  assert.equal(stream.n-stream.submitted,coalesced)
  runs.push({index,mode,all,incremental,measured,stream,frames,patches,bitmaps,direct,coalesced,layouts:last.layouts,moves:last.moves})
  console.log(index,mode,all?'all':'viewport',incremental?'local':'full',report.backend,measured.down,measured.move,measured.up,stream.submitted+'/'+stream.n)
  await writeFile('build/progress.json',JSON.stringify(report))
}
async function block(index,all){
  const b=await launch()
  try{
    report.browser=b.version()
    const page=await b.newPage({offline:true,viewport,deviceScaleFactor:1})
    page.setDefaultTimeout(15000)
    const errors=[]
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const task=async()=>1000*(await cdp.send('Performance.getMetrics')).metrics.find(m=>m.name==='TaskDuration').value
    // Alternate which variant goes first within each pair. The next route
    // starts with the checkbox left by its predecessor.
    for(const [pos,i] of order[index].entries()){
      const mode=modes[i]
      if(!pos)await page.goto(entry.href+'?measure&mode='+mode+(all?'&all':'')+(software?'&cpu':'')+(index%2?'':'&full'))
      else await page.click('[data-mode='+mode+']')
      for(const pass of [0,1]){
        const local=!!((index+pos+pass)%2)
        if(pass)await page.setChecked('#incremental',local)
        await page.waitForFunction(()=>window.experiment?.error||window.experiment?.last)
        await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
        await sample(page,mode,all,index,task,local)
        assert.deepEqual(errors,[])
      }
    }
  }finally{await b.close()}
}
for(let i=0;i<(smoke?1:4);i++){
  for(const all of (i%2?[true,false]:[false,true]))await block(i,all)
}
const summary=report.summary={}
for(const all of [false,true]){
  const group=summary[all?'all':'viewport']={}
  for(const mode of modes)for(const incremental of [false,true]){
    const pairs=runs.filter(r=>r.mode===mode&&r.all===all)
    if(!smoke)assert.equal(pairs.filter((r,i)=>i%2===0&&r.incremental===incremental).length,2)
    const samples=pairs.filter(r=>r.incremental===incremental)
    const mid=f=>round(median(samples.map(f)))
    group[mode]??={}
    group[mode][incremental?'local':'full']={down:mid(r=>r.measured.down),move:mid(r=>r.measured.move),
      area:mid(r=>median(r.measured.area)),painted:mid(r=>median(r.measured.painted)),total:samples[0].measured.total,
      first:mid(r=>r.measured.elapsed[0]),
      p95:round(p95(samples.flatMap(r=>r.measured.elapsed))),up:mid(r=>r.measured.up),
      mainTaskDown:mid(r=>r.measured.mainTask.down),mainTaskMoves:mid(r=>r.measured.mainTask.moves),
      mainTaskUp:mid(r=>r.measured.mainTask.up),submitted:samples.reduce((a,r)=>a+r.stream.submitted,0)}
  }
}
console.log(JSON.stringify(summary))
if(!smoke)await writeFile(software?'build/cpu.json':'incremental.json',JSON.stringify(report,null,2)+'\n')
