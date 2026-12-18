import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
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
const paired=process.argv.includes('--pixi')
const modes=paired?['rustgpu','pixigl','wgpu','pixigpu']:['cpui','skcpu','skgpu','rustgpu']
const routes={cpui:'CPUI',skcpu:'CPU',skgpu:'WebGL2',rustgpu:'Rust WebGL2',
  pixigl:'PixiJS WebGL2',wgpu:'BrowserWebGpu',pixigpu:'PixiJS WebGPU'}
const isPixi=mode=>mode==='pixigl'||mode==='pixigpu'
const gpuCounters=['draws','instances','uploadedBytes']
const counters=mode=>isPixi(mode)?['updated']:mode==='rustgpu'||mode==='wgpu'?gpuCounters:[]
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
const pages=paired?['rustgpu','wgpu','pixi']:['sk','cpui','rustgpu']
for(const key of pages)for(const ext of key==='pixi'?['html']:['html','wasm']){
  const file=key+'.'+ext
  // All four paired modes use the same panel geometry and measurement CSS.
  const source=paired&&ext==='html'&&key!=='pixi'?'pixi-'+file:file
  files.set('/'+file,await readFile('build/'+source))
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

// Run once per fresh page, after all drag and memory measurements. Both
// timestamps come from the page. Polling only retrieves the finished result.
async function editTitle(page,x,y){
  const field=page.locator('#card-editor')
  await page.mouse.dblclick(x,y)
  assert.equal(await field.inputValue(),'产品方案')
  const title='需求评审 · 42'
  await field.fill(title)
  const before=await field.evaluate(el=>{
    el.addEventListener('keydown',e=>{
      if(e.key==='Enter')experiment.enterAt=performance.now()
    },{capture:true,once:true})
    return {revision:experiment.last.revision,labels:experiment.liveText.labels}
  })
  await page.keyboard.press('Enter')
  await page.waitForFunction(n=>experiment.error||experiment.last.revision>n,before.revision)
  const after=await page.evaluate(()=>({
    elapsed:experiment.receivedAt-experiment.enterAt,last:experiment.last,
    labels:experiment.liveText.labels,error:experiment.error,
  }))
  assert.equal(after.error,undefined)
  assert.equal(after.last.revision,before.revision+1)
  assert.equal(after.last.patch,false)
  assert.ok(after.labels>before.labels,'expected a new rasterized title')
  assert.ok(Number.isFinite(after.elapsed)&&after.elapsed>=0)
  assert.equal(await field.count(),0)
  await page.mouse.dblclick(x,y)
  assert.equal(await field.inputValue(),title)
  await page.keyboard.press('Escape')
  return round(after.elapsed)
}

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
    const key=isPixi(mode)?'pixi':mode==='skcpu'||mode==='skgpu'?'sk':mode
    const route=url+'/'+key
    const expected=isPixi(mode)?[route+'.html']:[route+'.html',route+'.wasm']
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
    if(!isPixi(mode))assert.ok(start.incremental)
    assert.deepEqual(requests,expected)
    assert.match(start.inputs.rustgpu,/^[a-f0-9]{64}$/)
    if(paired){
      assert.equal(start.inputs.pixiVersion,'8.23.0')
      assert.match(start.inputs.pixijs,/^[a-f0-9]{64}$/)
      assert.deepEqual([start.last.x,start.last.y],all?[1970,842]:[570,376])
      assert.equal(start.height,all?1760:740)
    }
    report.inputs??=start.inputs
    assert.deepEqual(start.inputs,report.inputs)
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const task=async()=>1000*(await cdp.send('Performance.getMetrics')).metrics.find(m=>m.name==='TaskDuration').value
    counter=await monitor(browser,page)
    const rect=await page.locator(paired?'#stage canvas':'canvas').boundingBox()
    const point=(x,y)=>[rect.x+rect.width*(start.ox+x*start.scale)/1140,rect.y+rect.height*(start.oy+y*start.scale)/740]
    const {mouse}=page
    const [x,y]=point(start.last.x,start.last.y)
    const undo=point(start.width-177,37)
    const settle=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
    async function drag(steps,passes,measure){
      await mouse.move(x,y)
      await mouse.down()
      await settle()
      const before=paired?await page.evaluate(()=>experiment.liveText):null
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
      const after=paired?await page.evaluate(()=>experiment.liveText):null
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
      if(paired){
        assert.ok(before.labels>0&&before.glyphs>0)
        assert.deepEqual(after,before,'glyph or label rasterization during drag')
      }
      for(const e of moves){
        assert.equal(e.phase,'move')
        const stats=e.stats
        assert.equal(stats.changed,3)
        assert.equal(stats.layouts,down.stats.layouts)
        assert.equal(stats.cards,200)
        const {dirty,painted,total,updated}=stats.paint
        assert.ok(stats.patch)
        assert.equal(total,down.stats.paint.total)
        if(paired)assert.equal(stats.edges,3)
        if(isPixi(mode)){
          assert.equal(dirty,null)
          assert.ok(stats.paint.cached>0&&painted===total-stats.paint.cached)
          assert.ok(updated<=painted)
          assert.ok(updated<total)
        }else{
          assert.ok(dirty?.length===4&&dirty.every(Number.isInteger))
          const [l,t,r,b]=dirty
          assert.ok(0<=l&&l<r&&r<=1140&&0<=t&&t<b&&b<=740)
          assert.ok(Number.isInteger(painted)&&painted>0&&painted<total)
        }
        for(const key of counters(mode))
          assert.ok(Number.isSafeInteger(stats.paint[key])&&stats.paint[key]>0,'Invalid '+mode+' '+key)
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
      for(const key of counters(mode))data[key]=moves.map(e=>e.stats.paint[key])
      if(paired){
        const path=moves.map(({stats:s})=>[s.x,s.y,s.cards,s.edges,s.changed])
        data.geometry=createHash('sha256').update(JSON.stringify(path)).digest('hex')
        data.backend=start.last.backend
        data.labels=[before.labels,after.labels]
        data.glyphs=before.glyphs
        data.moveLayouts=moves.at(-1).stats.layouts-down.stats.layouts
        const peer=runs.find(r=>r.all===all)
        if(measure&&peer){
          assert.equal(data.geometry,peer.geometry,'different card trajectory')
          assert.equal(data.total,peer.total,'different visible node count')
        }
      }
      return data
    }
    await drag(8,1,false)
    await settle()
    await cdp.send('HeapProfiler.collectGarbage')
    await settle()
    const warm=await counter.sample()
    const data=await drag(24,repeats,true)
    const end=await counter.sample()
    if(paired){
      data.edit=await editTitle(page,x,y)
      assert.deepEqual(requests,expected)
    }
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
    await writeFile(paired?'build/pixi-progress.json':'build/progress.json',JSON.stringify(report))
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
    for(const key of counters(mode))group[mode][key]=mid(r=>median(r[key]))
    if(paired)group[mode].edit=mid(r=>r.edit)
  }
}
report.finished=new Date().toISOString()
console.log(summary)
const header=JSON.stringify({...report,runs:undefined},null,2).slice(0,-2)
const out=paired?(smoke?'build/pixi-smoke.json':'pixi-results.json'):(smoke?'build/smoke.json':'gpu-results.json')
await writeFile(out,header+',\n  "runs": [\n'+
  runs.map(r=>'    '+JSON.stringify(r)).join(',\n')+'\n  ]\n}\n')
