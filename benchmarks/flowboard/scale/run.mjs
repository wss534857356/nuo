import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import os from 'node:os'
import {start} from './server.mjs'
import {installDriver} from './driver.mjs'

process.chdir(fileURLToPath(new URL('..',import.meta.url)))
const engines={
  paper:['scale/paper',0], skia:['scale/paper',3], react:['scale/dom',0], rnw:['scale/rnw',0],
  ck:['flutter-ck',0], sw:['flutter-sw',0], ckPaint:['flutter-ck',3], swPaint:['flutter-sw',3],
  probe:['scale/probe',0], probeSkia:['scale/probe',3],
  plain:['scale/paper',0],diff:['scale/diff',0]
}
const groups=process.env.TARGETS?.split(',')||['paper','rnw','sw','ck','react','skia','ckPaint','swPaint']
const smoke=process.argv.includes('--smoke')
const rounds=smoke?1:Number(process.env.ROUNDS||3)
const label=process.env.LABEL||(smoke?'smoke':'main')
const out='build/scale-results/'+label
await mkdir(out+'/screens',{recursive:true})
const browser=await chromium.launch({headless:true,...(process.env.PAPER_BROWSER?
  {executablePath:process.env.PAPER_BROWSER}:{channel:'msedge'}),args:['--mute-audio','--enable-unsafe-swiftshader']})
const viewport={width:1000,height:600}
const env={started:new Date().toISOString(),browser:browser.version(),os:os.release(),cpu:os.cpus()[0].model,
  node:process.version,viewport,deviceScaleFactor:1,groups,rounds,smoke}
const raw=[]
const byTarget={}
const median=a=>{a=a.slice().sort((x,y)=>x-y);return (a[a.length>>1]+a[(a.length-1)>>1])/2}
const q=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*p)-1]
function summarize(){
  const summary={}
  for(const record of raw) {
    const {target,name,n,perStepMs,metrics,samples,elapsed}=record
    const key=target+'_'+name+'_'+n
    const group=summary[key]??={target,name,n,task:[],script:[],browserLayout:[],intervals:[],ack:[],all:[],rate:[],clear:[]}
    group.task.push(perStepMs)
    group.script.push(metrics.ScriptDuration)
    group.browserLayout.push(metrics.LayoutDuration+metrics.RecalcStyleDuration)
    group.rate.push(1000*record.steps/elapsed)
    for(const step of samples) {
      group.all.push(step.interval)
      if(!step.empty) {group.intervals.push(step.interval);group.ack.push(step.ack)}
      else group.clear.push(step.ack)
    }
  }
  return Object.values(summary).map(g=>({
    target:g.target,name:g.name,n:g.n,runs:g.task.length,visibleSteps:g.intervals.length,
    taskMs:median(g.task),scriptMs:median(g.script),styleAndLayoutMs:median(g.browserLayout),
    medianAckMs:median(g.ack),medianClearAckMs:g.clear.length?median(g.clear):null,
    intervalP50:median(g.intervals),intervalP95:q(g.intervals,.95),intervalP99:q(g.intervals,.99),
    over25:g.intervals.filter(x=>x>25).length,medianStepsPerSecond:median(g.rate),
    tasks:g.task
  }))
}
async function checkpoint() {
  const summary=summarize()
  await writeFile(out+'/raw.json',JSON.stringify({env,byTarget,raw}))
  await writeFile(out+'/summary.json',JSON.stringify({env,summary},null,2))
}

function casesFor(target,extended,round){
  const kind=engines[target][1], paper=/^(paper|skia|probe)/.test(target)
  const sizes=paper ? (extended?[10000]:[100,1000]) : [100,1000,10000]
  const list=[]
  function add(name,n,times,mode=kind){
    list.push({name,n,kind:mode,steps:smoke?2:times})
  }
  for(const n of sizes){
    add('mount',n,n===10000?3:8)
    add('update',n,n===10000?8:20)
  }
  if(!extended){
    for(const n of [100,500,1000])add('drag',n,64)
    add('animation',1000,64)
    // These workloads belong to PUI, not RSC2. Both Flutter painters use
    // identical line handling, so also avoid duplicating them.
    if(kind===0){
      for(const n of [100,1000,5000])add('edges',n,26,1)
      for(const n of [10,50,100])add('flex',n,8,2)
    }
    if(round===0)add('memory',1000,100)
  }
  const selected=process.env.CASES?.split(',')
  return list.filter(c=>!selected||selected.includes(c.name)||selected.includes(c.name+c.n))
}
async function probePixels(page,conf,target,index){
  await page.evaluate(i=>window.preview(i),index)
  const expected=await page.evaluate(i=>window.probePixels(i),index)
  const png=await page.screenshot()
  const check=await page.evaluate(async ({src,points,lines})=>{
    const img=new Image()
    img.src='data:image/png;base64,'+src
    await img.decode()
    const el=document.createElement('canvas');el.width=1000;el.height=600
    const ctx=el.getContext('2d')
    ctx.drawImage(img,0,0)
    const data=ctx.getImageData(0,0,1000,600).data
    const colors=[[49,121,104],[242,156,72],[99,117,202],[207,72,85],[255,255,255]]
    const failures=[]
    for(const [x,y,k] of points){
      const i=(y*1000+x)*4
      const rgb=[data[i],data[i+1],data[i+2]]
      if(!rgb.every((v,j)=>Math.abs(v-colors[k][j])<=(lines?67:4)))failures.push({x,y,k,rgb})
    }
    return {checked:points.length,failures}
  },{src:png.toString('base64'),points:expected,lines:conf.kind===1})
  const key=[target,conf.name,conf.n,index].join('-')
  if(check.failures.length||index===1&&conf.n>=1000||conf.name==='drag'&&conf.n===1000)
    await writeFile(out+'/screens/'+key+'.png',png)
  if(check.failures.length) throw Error(key+' pixel mismatch '+check.failures.length+' '+JSON.stringify(check.failures.slice(0,3)))
  return check.checked
}
async function measure(target,extended,round){
  const list=casesFor(target,extended,round)
  if (!list.length)return
  const dir='build/'+(extended?'scale/extended':engines[target][0])
  const {url,server}=await start(dir)
  const page=await browser.newPage({viewport,deviceScaleFactor:1,serviceWorkers:'block'})
  const requests=[],errors=[]
  try {
    page.setDefaultTimeout(45000)
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const counters=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
    const heap=async()=>{
      await cdp.send('HeapProfiler.collectGarbage')
      return {...await cdp.send('Runtime.getHeapUsage'),...await cdp.send('Memory.getDOMCounters')}
    }
    page.on('pageerror',e=>{errors.push(e.message);console.error(target,e.message.slice(0,200))})
    page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url().replace(url,''))})
    page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())})
    page.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text().slice(0,180))}})
    await page.addInitScript(installDriver)
    await page.goto(url)
    await page.waitForFunction(()=>window.renderBench||window.setupError)
    assert.equal(await page.evaluate(()=>window.setupError),undefined)
    const gpu=await page.evaluate(()=>{
      const gl=document.createElement('canvas').getContext('webgl')
      const ext=gl?.getExtension('WEBGL_debug_renderer_info')
      const name=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unavailable'
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
      return name
    })
    if(target.startsWith('sw'))assert.ok(requests.some(x=>/skwasm.*wasm/.test(x)),JSON.stringify(requests))
    if(target.startsWith('ck'))assert.ok(requests.some(x=>/canvaskit.*wasm/.test(x)),JSON.stringify(requests))
    const key=target+(extended?'-10k':'')
    const activeEngine=await page.evaluate(()=>({skwasm:!!window._flutter_skwasmInstance?.wasmExports,
      canvasKit:!!window.flutterCanvasKit, isolated:crossOriginIsolated}))
    if(target.startsWith('sw'))assert.equal(activeEngine.skwasm,true)
    if(target.startsWith('ck'))assert.equal(activeEngine.canvasKit,true)
    const info=byTarget[key]??={gpu,activeEngine,requests:[],pixelChecks:0,
      digest:createHash('sha256').update(await readFile(dir+'/'+(target.startsWith('sw')?'main.dart.wasm':
        target.startsWith('ck')?'main.dart.js':'main.js'))).digest('hex')}
    for(const conf of list){
      if(!round){
        await page.evaluate(c=>window.setupCase(c,0),conf)
        info.pixelChecks+=await probePixels(page,conf,target,0)
        if(!['mount','flex','memory'].includes(conf.name))
          info.pixelChecks+=await probePixels(page,conf,target,1)
      }
      await page.evaluate(c=>window.setupCase(c,c.n===10000?2:6),conf)
      const memory=conf.name==='memory'
      const startMem=memory?await heap():null
      const before=await counters()
      const {samples,elapsed}=await page.evaluate(([n,probe])=>window.timeCase(n,probe),
        [conf.steps,target.startsWith('probe')])
      const after=await counters()
      const endMem=memory?await heap():null
      const paired=['mount','flex','memory'].includes(conf.name)
      assert.equal(samples.length,conf.steps*(paired?2:1))
      assert.equal(samples.filter(s=>!s.empty).length,conf.steps)
      assert.ok(elapsed>0)
      const metrics={}
      for(const k of ['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration']){
        metrics[k]=1000*(after[k]-before[k])/conf.steps
        assert.ok(Number.isFinite(metrics[k]))
      }
      assert.deepEqual(errors,[])
      assert.ok(requests.every(r=>!r.startsWith('http')),'External URL requested: '+requests.join(','))
      raw.push({target,extended,round,...conf,samples,elapsed,metrics,perStepMs:metrics.TaskDuration,startMem,endMem})
      console.log(round+1,key,conf.name,conf.n,'task',metrics.TaskDuration.toFixed(2),
        'p95',q(samples.filter(s=>!s.empty).map(s=>s.interval),.95).toFixed(2))
    }
    info.requests.push(requests)
    await checkpoint()
  }finally{await page.close();server.close()}
}

try{
  for(let i=0;i<rounds;i++){
    const order=i%2?[...groups].reverse():groups.slice(i).concat(groups.slice(0,i))
    for(const name of order){
      await measure(name,false,i)
      if(name==='paper'||name==='skia') await measure(name,true,i)
    }
  }
  env.completed=new Date().toISOString()
}finally{await checkpoint();await browser.close()}
