import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import { strict as assert } from 'node:assert'
import os from 'node:os'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const check=process.argv.includes('--check')
const culled=process.argv.includes('--culled')
const prefix=culled?'culled-':''
assert.ok(!(check&&culled),'Run --culled after the full comparison')
const sizes=check?[15]:culled?[1000]:[100,500,1000], rounds=check?1:3, steps=check?8:30
const viewport={width:1140,height:740}
const manifest=JSON.parse(await readFile('build/'+prefix+'manifest.json','utf8'))
const full=culled?JSON.parse(await readFile('results.json','utf8')):null
if(culled) {
  assert.equal(manifest.baseline,full.manifest.app)
  for(const key of ['wideWasm','wideHost','rnwHost','graph','card'])assert.equal(manifest[key],full.manifest[key])
}
const hash=b=>createHash('sha256').update(b).digest('hex')
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.wasm':'application/wasm','.css':'text/css','.png':'image/png'}
const cache=new Map()
for(const size of sizes) for(const target of ['paper','rnw']){
  const names=['index.html','host.js','app.js','assets/mark.png']
  if(target==='paper')names.push('style.css','canvaskit.js','canvaskit.wasm','scene.wasm')
  for(const file of names) {
    let path='../build/'+target+'/'+file
    if(file==='app.js')path='build/'+prefix+'app.js'
    if(size>100&&target==='paper'){
      if(file==='host.js')path='build/host-wide.js'
      if(file==='scene.wasm')path='../core/build/extended/scene.wasm'
    }
    const bytes=await readFile(path)
    if(file==='app.js')assert.equal(hash(bytes),manifest.app)
    if(file==='host.js')assert.equal(hash(bytes),target==='rnw'?manifest.rnwHost:size>100?manifest.wideHost:manifest.stockHost)
    if(file==='scene.wasm')assert.equal(hash(bytes),size>100?manifest.wideWasm:manifest.stockWasm)
    cache.set('/'+target+'/'+size+'/'+(file==='index.html'?'':file),{bytes,type:mime[extname(file)]})
  }
}
const server=createServer((req,res)=>{
  const f=cache.get(req.url)
  if(!f)return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':f.type,'Cache-Control':'no-store'}).end(f.bytes)
})
const browser=await chromium.launch({headless:true,...(process.env.PAPER_BROWSER?
  {executablePath:process.env.PAPER_BROWSER}:{channel:'msedge'})})
await new Promise((ok,bad)=>server.once('error',bad).listen(0,'127.0.0.1',ok))
const base='http://127.0.0.1:'+server.address().port
const env={utc:new Date().toISOString(),browser:browser.version(),cpu:os.cpus()[0].model,
  node:process.version,viewport,steps,rounds,
  rnw:JSON.parse(await readFile('../node_modules/react-native-web/package.json')).version}
const sleepFrames=page=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
const quantile=(xs,q)=>[...xs].sort((a,b)=>a-b)[Math.ceil(xs.length*q)-1]
const near=(a,b)=>assert.ok(Math.abs(a-b)<=.51,JSON.stringify({actual:a,expected:b}))
function geometry(){
  const cards=Array.from(document.querySelectorAll('[data-testid^="card-"]'))
  const points=cards.map(el=>{
    const r=el.getBoundingClientRect()
    return [el.dataset.testid,Math.round(r.x*4)/4,Math.round(r.y*4)/4,r.width,r.height]
  }).sort((a,b)=>a[0].localeCompare(b[0]))
  return {points,ports:document.querySelectorAll('[data-testid^="port-"]').length,
    visible:points.filter(([,x,y,w,h])=>x<innerWidth&&y<innerHeight&&x+w>0&&y+h>0).length,
    elements:document.querySelectorAll('#app *').length,
    widgets:document.querySelectorAll('#app [data-kind]').length}
}
function readGraph(){
  const g=window.__diagnosticGraph
  const {c,...others}=g.positions
  return {size:g.order.length,positions:Object.keys(g.positions).length,links:g.links.length,
    stationary:JSON.stringify(others),center:c,front:g.order.at(-1)}
}
function probe(){
  const target=document.querySelector('[data-testid="card-c"]')
  const start=target.getBoundingClientRect(),ox=start.x+start.width/2,oy=start.y+start.height/2
  const inputs=[],frames=[]
  const capture=e=>{
    if(e.buttons&1)inputs.push({dx:e.clientX-ox,dy:e.clientY-oy,time:performance.now(),trusted:e.isTrusted})
  }
  document.addEventListener('pointermove',capture,true)
  let handle
  function sample(ts){
    const r=target.getBoundingClientRect()
    frames.push({ts,time:performance.now(),dx:r.x-start.x,dy:r.y-start.y})
    handle=requestAnimationFrame(sample)
  }
  handle=requestAnimationFrame(sample)
  window.completeProbe=()=>{
    cancelAnimationFrame(handle)
    document.removeEventListener('pointermove',capture,true)
    return {inputs,frames}
  }
}
const reference=new Map()
async function run(target,size,iteration){
  const context=await browser.newContext({viewport,deviceScaleFactor:1})
  try{
    const p=await context.newPage()
    p.setDefaultTimeout(18000)
    const cdp=await context.newCDPSession(p)
    await cdp.send('Performance.enable')
    const counters=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
    const errors=[]
    p.on('pageerror',e=>{console.warn(e.message);errors.push(e.message)})
    p.on('response',r=>{if(!r.ok())errors.push(r.url())})
    const response=p.waitForResponse(r=>r.url().endsWith('/app.js'))
    await p.goto(base+'/'+target+'/'+size+'/')
    assert.equal(hash(await (await response).body()),manifest.app)
    const id=name=>p.getByTestId(name)
    const center=async name=>{
      const r=await id(name).boundingBox()
      return [r.x+r.width/2,r.y+r.height/2]
    }
    const edges=()=>p.evaluate(()=>['a-c','b-c','c-d'].map(name=>
      document.querySelector('[data-testid="edge-'+name+'"] path').getAttribute('d')))
    await id('card-c').waitFor()
    await p.evaluate(()=>document.fonts.ready)
    await sleepFrames(p)
    const {points,...tree}=await p.evaluate(geometry)
    const mounted=culled?15:size
    assert.equal(points.length,mounted)
    assert.equal(tree.visible,15)
    assert.equal(tree.ports,2*mounted)
    const startGraph=culled?await p.evaluate(readGraph):null
    if(culled){
      assert.equal(startGraph.size,1000)
      assert.equal(startGraph.positions,1000)
      assert.equal(startGraph.links,3)
    }
    const [x,y]=await center('card-c')
    near(x,570);near(y,376)
    const beforeEdges=await edges()
    if(!reference.has(size))reference.set(size,{points,beforeEdges})
    assert.deepEqual(points,reference.get(size).points)
    assert.deepEqual(beforeEdges,reference.get(size).beforeEdges)
    if(!iteration)await p.screenshot({path:'build/'+prefix+target+'-'+size+'.png'})
    // Warm both drag branches, verify link creation, undo, and restoration.
    await p.mouse.move(...await center('port-c-r'));await p.mouse.down()
    await p.mouse.move(...await center('card-e'),{steps:5})
    await id('preview').waitFor()
    await p.mouse.up()
    await id('edge-c-e').waitFor()
    await id('undo').click()
    await id('edge-c-e').waitFor({state:'detached'})
    await p.mouse.move(x,y);await p.mouse.down()
    await p.mouse.move(x+60,y+36,{steps:6});await p.mouse.up()
    await sleepFrames(p)
    near((await center('card-c'))[0],x+60)
    await id('reset').click();await sleepFrames(p)
    assert.deepEqual(await edges(),beforeEdges)
    await p.mouse.move(x,y);await p.mouse.down()
    await sleepFrames(p)
    await p.evaluate(probe)
    const before=await counters()
    for(let i=1;i<=steps;i++)await p.mouse.move(x+i*3,y+Math.round(46*Math.sin(2*Math.PI*i/steps)))
    await sleepFrames(p)
    const after=await counters()
    const {frames,inputs}=await p.evaluate(()=>window.completeProbe())
    await p.mouse.up();await sleepFrames(p)
    const final=await center('card-c')
    near(final[0],x+steps*3);near(final[1],y)
    const movedEdges=await edges()
    assert.equal(movedEdges.filter((d,i)=>d!==beforeEdges[i]).length,3)
    const baseline=reference.get(size)
    baseline.movedEdges??=movedEdges
    assert.deepEqual(movedEdges,baseline.movedEdges)
    assert.deepEqual(errors,[])
    assert.equal(inputs.length,steps)
    assert.ok(inputs.every(e=>e.trusted))
    let diagnostic
    if(culled){
      const endGraph=await p.evaluate(readGraph)
      assert.equal(endGraph.size,1000)
      assert.equal(endGraph.positions,1000)
      assert.equal(endGraph.links,3)
      assert.equal(endGraph.front,'c')
      assert.equal(endGraph.stationary,startGraph.stationary)
      assert.notEqual(endGraph.center.u,startGraph.center.u)
      const checkGeometry=await p.evaluate(geometry)
      assert.equal(checkGeometry.points.length,15)
      assert.equal(checkGeometry.visible,15)
      const original=full.raw.find(r=>r.target===target&&r.size===size&&r.iteration===iteration)
      assert.deepEqual(beforeEdges,original.beforeEdges)
      assert.deepEqual(movedEdges,original.movedEdges)
      assert.deepEqual(final,original.final)
      const trace=r=>r.map(({dx,dy})=>[dx,dy])
      assert.deepEqual(trace(inputs),trace(original.inputs))
      diagnostic={positionCount:endGraph.positions,start:startGraph.center,end:endGraph.center,
        stationaryHash:hash(endGraph.stationary),retainedOrder:endGraph.size,visible:checkGeometry.visible}
    }
    const observed=[]
    for(const event of inputs) {
      const frame=frames.find(f=>f.time>=event.time&&Math.abs(f.dx-event.dx)<.5&&Math.abs(f.dy-event.dy)<.5)
      if(frame)observed.push(frame.time-event.time)
    }
    const intervals=frames.slice(1).flatMap((f,i)=>f.time>=inputs[0].time&&frames[i].time<=inputs.at(-1).time?[f.ts-frames[i].ts]:[])
    assert.ok(intervals.length>0&&observed.length>0)
    const cost=name=>(after[name]-before[name])*1000/inputs.length
    const metrics={taskMs:cost('TaskDuration'),scriptMs:cost('ScriptDuration'),
      layoutStyleMs:cost('LayoutDuration')+cost('RecalcStyleDuration'),
      frameP95:quantile(intervals,.95),over25:intervals.filter(n=>n>25).length,
      observed:observed.length,received:inputs.length,observedP95:quantile(observed,.95),
      elapsedMs:inputs.at(-1).time-inputs[0].time}
    assert.ok(Object.values(metrics).every(Number.isFinite))
    console.log(size,target,iteration+1,JSON.stringify(metrics))
    return {size,target,iteration,metrics,tree,diagnostic,geometry:hash(JSON.stringify(points)),beforeEdges,movedEdges,final,frames,inputs}
  }finally{await context.close()}
}
const raw=[]
try{
  for(const size of sizes)for(let i=0;i<rounds;++i) {
    for(const target of i%2?['rnw','paper']:['paper','rnw']){
      raw.push(await run(target,size,i))
      await writeFile('build/'+prefix+'progress.json',JSON.stringify({env,manifest,raw},null,2))
    }
  }
  const summary=[]
  for (const size of sizes) for(const target of ['paper','rnw']) {
    const list=raw.filter(r=>r.size===size&&r.target===target)
    const stats=Object.fromEntries(Object.keys(list[0].metrics).map(key=>{
      const values=list.map(r=>r.metrics[key])
      return [key,{median:quantile(values,.5),min:Math.min(...values),max:Math.max(...values)}]
    }))
    summary.push({size,target,tree:list[0].tree,stats})
  }
  env.end=new Date().toISOString()
  await writeFile(check?'build/check.json':prefix+'results.json',JSON.stringify({env,manifest,summary,raw},null,2)+'\n')
}finally{await browser.close();server.close()}
