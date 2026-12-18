import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {performance} from 'node:perf_hooks'
import assert from 'node:assert/strict'
import os from 'node:os'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {monitor} from './memory.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const smoke=process.argv.includes('--smoke')
const modes=['cpui','skcpu','skgpu','rustgpu']
const routes={cpui:'CPUI',skcpu:'CPU',skgpu:'WebGL2',rustgpu:'Rust WebGL2'}
const gpuCounters=['draws','instances','uploadedBytes']
// Balance ordinal position and the order of each pair within a block.
const order=[[0,1,3,2],[1,2,0,3],[2,3,1,0],[3,0,2,1]]
const viewport={width:1440,height:900}
const repeats=smoke?1:3
const runs=[]
const report={started:new Date().toISOString(),os:os.release(),cpu:os.cpus()[0].model,
  viewport,dpr:1,steps:24,repeats,order,modes,runs}
const median=xs=>{const a=xs.toSorted((a,b)=>a-b);return (a[(a.length-1)>>1]+a[a.length>>1])/2}
const p95=xs=>xs.toSorted((a,b)=>a-b)[Math.ceil(xs.length*.95)-1]
const round=n=>+n.toFixed(3)
const files=new Map()
for(const key of ['sk','cpui','rustgpu'])for(const ext of ['html','wasm']){
  const file=key+'.'+ext
  files.set('/'+file,await readFile('build/'+file))
}
const server=createServer((req,res)=>{
  if(!files.has(req.url.split('?')[0])){res.writeHead(404);res.end();return}
  const path=req.url.split('?')[0]
  res.setHeader('Content-Type',path.endsWith('wasm')?'application/wasm':'text/html;charset=utf-8')
  res.end(files.get(path))
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const url='http://127.0.0.1:'+server.address().port
async function sample(mode,all,index){
  const browser=await launch()
  let counter
  try{
    report.browser??=browser.version()
    const page=await browser.newPage({viewport,deviceScaleFactor:1})
    const errors=[],requests=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(!r.url().startsWith('blob:'))requests.push(r.url().split('?')[0])})
    page.setDefaultTimeout(18000)
    const key=mode==='skcpu'||mode==='skgpu'?'sk':mode
    const route=url+'/'+key
    await page.goto(route+'.html?measure&mode='+mode+(all?'':'&viewport'))
    await page.waitForFunction(()=>window.experiment?.error||window.experiment?.last)
    const start=await page.evaluate(()=>experiment)
    assert.equal(start.error,undefined)
    assert.equal(start.mode,mode)
    assert.equal(start.partialUpload,mode==='skcpu')
    assert.equal(start.last.backend,routes[mode])
    assert.equal(start.last.cards,200)
    assert.equal(start.last.edges,3)
    assert.equal(start.width,all?4160:1140)
    assert.ok(start.incremental)
    assert.deepEqual(requests,[route+'.html',route+'.wasm'])
    assert.match(start.inputs.rustgpu,/^[a-f0-9]{64}$/)
    report.inputs??=start.inputs
    assert.deepEqual(start.inputs,report.inputs)
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const task=async()=>1000*(await cdp.send('Performance.getMetrics')).metrics.find(m=>m.name==='TaskDuration').value
    counter=await monitor(browser,page)
    const rect=await page.locator('canvas').boundingBox()
    const point=(x,y)=>[rect.x+rect.width*(start.ox+x*start.scale)/1140,rect.y+rect.height*(start.oy+y*start.scale)/740]
    const {mouse}=page
    const [x,y]=point(start.last.x,start.last.y)
    const undo=point(start.width-177,37)
    const settle=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
    async function drag(steps,passes,measure){
      await mouse.move(x,y)
      await mouse.down()
      await settle()
      const base=measure?await task():0
      const first=await counter.sample()
      const at=performance.now()
      // No page evaluations, DOM observers or counter sampling between input
      // steps. Reverse the path every 24 moves without releasing the card.
      for(let k=0;k<passes;k++)for(let i=1;i<=steps;i++){
        const j=k%2?steps-i:i
        await mouse.move(x+2*j,y+9*Math.sin(j/3))
      }
      const wall=performance.now()-at
      const last=await counter.sample()
      const busy=measure?await task()-base:0
      await mouse.up()
      const trace=await page.evaluate(()=>experiment)
      assert.equal(trace.error,undefined)
      const events=trace.events.slice(-steps*passes-2)
      const down=events[0],up=events.at(-1),moves=events.slice(1,-1)
      assert.equal(down.phase,'down')
      assert.equal(up.phase,'up')
      assert.equal(moves.length,steps*passes)
      assert.equal(up.stats.moves-down.stats.moves,moves.length)
      assert.ok(up.stats.layouts>down.stats.layouts)
      assert.equal(last.pid,first.pid)
      for(const e of moves){
        assert.equal(e.phase,'move')
        const stats=e.stats
        assert.equal(stats.changed,3)
        assert.equal(stats.layouts,down.stats.layouts)
        assert.equal(stats.cards,200)
        const {dirty,painted,total}=stats.paint
        assert.ok(stats.patch&&dirty?.length===4&&dirty.every(Number.isInteger))
        const [l,t,r,b]=dirty
        assert.ok(0<=l&&l<r&&r<=1140&&0<=t&&t<b&&b<=740)
        assert.equal(total,down.stats.paint.total)
        assert.ok(Number.isInteger(painted)&&painted>0&&painted<total)
        if(mode==='rustgpu')for(const key of gpuCounters)
          assert.ok(Number.isSafeInteger(stats.paint[key])&&stats.paint[key]>0,'Invalid Rust GPU '+key)
        assert.ok(Math.abs(stats.x-start.last.x-(e.x-down.x))<.1 && Math.abs(stats.y-start.last.y-(e.y-down.y))<.1)
        assert.equal(stats.backend,routes[mode])
      }
      assert.ok(Math.abs(up.stats.x-moves.at(-1).stats.x)<.1 && Math.abs(up.stats.y-moves.at(-1).stats.y)<.1)
      await mouse.click(...undo)
      const reset=await page.evaluate(()=>experiment.last)
      assert.ok(Math.abs(reset.x-start.last.x)<.1 && Math.abs(reset.y-start.last.y)<.1)
      const data={down:round(down.elapsed),up:round(up.elapsed),elapsed:moves.map(e=>round(e.elapsed)),
        draw:moves.map(e=>round(e.stats.draw)),painted:moves.map(e=>e.stats.paint.painted),
        total:down.stats.paint.total,wall:round(wall),busy:round(busy),cpu:last.cpuMs-first.cpuMs,
        cpuStart:first.cpuMs,cpuEnd:last.cpuMs}
      if(mode==='rustgpu')for(const key of gpuCounters)data[key]=moves.map(e=>e.stats.paint[key])
      return data
    }
    await drag(8,1,false)
    await settle()
    await cdp.send('HeapProfiler.collectGarbage')
    await settle()
    const warm=await counter.sample()
    const data=await drag(24,repeats,true)
    const end=await counter.sample()
    if((mode==='skgpu'||mode==='rustgpu')&&!report.webgl){
      report.webgl=await page.evaluate(()=>{
        const gl=new OffscreenCanvas(1,1).getContext('webgl2')
        const ext=gl?.getExtension('WEBGL_debug_renderer_info')
        return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unavailable'
      })
    }
    assert.deepEqual(errors,[])
    assert.equal(warm.pid,end.pid)
    const result={index,mode,all,warm,end,...data}
    runs.push(result)
    console.log(index,mode,all?'all':'viewport',round(median(data.elapsed)),round(data.cpu/repeats),round(warm.privateMiB))
    await writeFile('build/progress.json',JSON.stringify(report))
  }finally{counter?.dispose();await browser.close()}
}
try{
  for(let i=0;i<(smoke?1:order.length);i++){
    for(const all of (i%2?[false,true]:[true,false])){
      for(const n of order[i])await sample(modes[n],all,i+1)
    }
  }
}finally{server.close()}
const summary=report.summary={}
for(const all of [true,false]){
  const group=summary[all?'all':'viewport']={}
  for(const mode of modes){
    const rows=runs.filter(r=>r.all===all&&r.mode===mode)
    const mid=f=>round(median(rows.map(f)))
    const span=f=>[round(Math.min(...rows.map(f))),round(Math.max(...rows.map(f)))]
    const memory=r=>r.warm.privateMiB,cpu=r=>r.cpu/repeats,move=r=>median(r.elapsed)
    group[mode]={move:mid(move),p95:round(p95(rows.flatMap(r=>r.elapsed))),cpu:mid(cpu),memory:mid(memory),
      down:mid(r=>r.down),up:mid(r=>r.up),mainTask:mid(r=>r.busy/repeats),wall:mid(r=>r.wall/repeats),
      drawn:mid(r=>median(r.painted)),total:mid(r=>r.total),n:rows.length*repeats*24,
      range:{move:span(move),cpu:span(cpu),memory:span(memory)}}
    if(mode==='rustgpu')for(const key of gpuCounters)group[mode][key]=mid(r=>median(r[key]))
  }
}
report.finished=new Date().toISOString()
console.log(summary)
const header=JSON.stringify({...report,runs:undefined},null,2).slice(0,-2)
await writeFile(smoke?'build/smoke.json':'gpu-results.json',header+',\n  "runs": [\n'+
  runs.map(r=>'    '+JSON.stringify(r)).join(',\n')+'\n  ]\n}\n')
