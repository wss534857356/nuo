import {chromium} from 'playwright-core'
import {strict as assert} from 'node:assert'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import os from 'node:os'
import {start} from './serve.mjs'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const rounds=Number(process.env.ROUNDS||8)
const steps=90
const viewport={width:1140,height:740}
const browser=await chromium.launch({headless:true,...(process.env.PAPER_BROWSER ?
  {executablePath:process.env.PAPER_BROWSER}:{channel:'msedge'})})
const {server,base,files}=await start()
const quantile=(list,p)=>list.slice().sort((a,b)=>a-b)[Math.ceil(list.length*p)-1]
const median=list=>{
  const v=list.slice().sort((a,b)=>a-b)
  return (v[(v.length-1)>>1]+v[v.length>>1])/2
}
const raw=[]
const targets=['paper','rnw']
const react=JSON.parse(await readFile('node_modules/react/package.json')).version
const rnw=JSON.parse(await readFile('node_modules/react-native-web/package.json')).version
const env={time:new Date().toISOString(),os:os.release(),cpu:os.cpus()[0].model,
  browser:browser.version(),node:process.version,react,rnw,rounds,steps,viewport}
const expected=new Map()

function install(){
  // Same navigation marker on both pages, independent of their loading widgets.
  const ready=new MutationObserver(()=>{
    if (!document.querySelector('[data-testid=card-c]') ||
        document.querySelectorAll('[data-testid^=edge-]').length<3) return
    ready.disconnect()
    document.fonts.ready.then(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const rect=document.querySelector('[data-testid=card-c]').getBoundingClientRect()
      if(rect.width>0&&rect.height>0)window.readyAt=performance.now()
    })))
  })
  ready.observe(document,{subtree:true,childList:true})
}
function begin(){
  const target=document.querySelector('[data-testid=card-c]')
  const inputs=[],frames=[]
  const rect=target.getBoundingClientRect()
  const ox=rect.x+rect.width/2,oy=rect.y+rect.height/2
  const capture=e=>{
    if(e.buttons&1)inputs.push({dx:e.clientX-ox,dy:e.clientY-oy,time:performance.now()})
  }
  document.addEventListener('pointermove',capture,true)
  let loop
  function frame(ts){
    const r=target.getBoundingClientRect()
    const dx=r.x-rect.x,dy=r.y-rect.y
    const time=performance.now()
    frames.push({ts,time,dx,dy})
    loop=requestAnimationFrame(frame)
  }
  loop=requestAnimationFrame(frame)
  window.stopProbe=()=>{
    cancelAnimationFrame(loop)
    document.removeEventListener('pointermove',capture,true)
    return {frames,inputs}
  }
}

async function run(target,iteration){
  const ctx=await browser.newContext({viewport,deviceScaleFactor:1})
  try{
    const p=await ctx.newPage()
    p.setDefaultTimeout(8000)
    const cdp=await ctx.newCDPSession(p)
    await cdp.send('Performance.enable')
    const counters=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.on('response',r=>{if(!r.ok())errors.push(r.url()+': '+r.status())})
    const requests=[]
    p.on('request',r=>{ if(r.url().startsWith('http'))requests.push(r.url()) })
    await p.addInitScript(install)
    await p.goto(base+target+'/')
    await p.waitForFunction(()=>window.readyAt)
    const ready=await p.evaluate(()=>window.readyAt)
    const id=x=>p.getByTestId(x)
    const position=async code=>{
      const r=await id(code).boundingBox()
      return [r.x+r.width/2,r.y+r.height/2]
    }
    const near=(a,b,tolerance=.6)=>assert.ok(Math.hypot(a[0]-b[0],a[1]-b[1])<=tolerance,
      'Unexpected geometry '+JSON.stringify({a,b}))
    const wait=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    const points={}
    for (const code of ['card-a','card-b','card-c','card-d','card-e','port-c-r']) {
      const point=await position(code)
      if(!expected.has(code)) expected.set(code,point)
      near(point,expected.get(code),2)
      points[code]=point
    }
    const [x,y]=points['card-c']
    assert.deepEqual([x,y],[570,376])
    const loaded = requests.map(url=>{
      assert.ok(url.startsWith(base+target+'/'),'unexpected remote resource '+url)
      return url.slice((base+target+'/').length)||'index.html'
    })
    const payload=loaded.reduce((sum,k)=>sum+files[target][k].served,0)
    if (!iteration) await p.screenshot({path:'build/'+target+'.png'})
    // First prove the comparison host can create and undo an actual link.
    await p.mouse.move(...points['port-c-r']);await p.mouse.down()
    await p.mouse.move(...points['card-e'],{steps:12})
    await id('preview').waitFor()
    await p.mouse.up()
    await id('edge-c-e').waitFor()
    await id('undo').click()
    await id('edge-c-e').waitFor({state:'detached'})
    const edge=()=>id('edge-c-d').locator('path').getAttribute('d')
    const d=await edge()
    // Warm the movement branch on precisely the same card.
    await p.mouse.move(x,y);await p.mouse.down()
    await p.mouse.move(x+60,y+36,{steps:24});await p.mouse.up();await wait()
    near(await position('card-c'),[x+60,y+36])
    await id('reset').click();await wait()
    near(await position('card-c'),[x,y])
    assert.equal(await edge(),d)
    await p.mouse.move(x,y);await p.mouse.down()
    await wait()
    await p.evaluate(begin)
    const before=await counters()
    for(let i=1;i<=steps;i++) {
      await p.mouse.move(x+i,y+Math.round(46*Math.sin(2*Math.PI*i/steps)))
    }
    await wait()
    const after=await counters()
    const {frames,inputs}=await p.evaluate(()=>window.stopProbe())
    await p.mouse.up();await wait()
    near(await position('card-c'),[x+steps,y])
    assert.notEqual(await edge(),d)
    assert.deepEqual(errors,[])
    assert.equal(inputs.length,steps)
    const times=[]
    for(const e of inputs){
      const visible=frames.find(f=>f.time>=e.time && Math.abs(f.dx-e.dx)<.5 && Math.abs(f.dy-e.dy)<.5)
      if (visible) times.push(visible.time-e.time)
    }
    const intervals=frames.slice(1).flatMap((f,i)=>f.time>=inputs[0].time &&
      frames[i].time<=inputs.at(-1).time ? [f.ts-frames[i].ts]:[])
    assert.ok(times.length>0&&intervals.length>0)
    const durations={}
    for(const k of ['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration']){
      durations[k]=(after[k]-before[k])*1000/inputs.length
      assert.ok(Number.isFinite(durations[k]))
    }
    const summary={payload,ready,received:inputs.length,observed:times.length,
      moveTask:durations.TaskDuration,moveScript:durations.ScriptDuration,
      moveStyleLayout:durations.LayoutDuration+durations.RecalcStyleDuration,
      frameP95:quantile(intervals,.95),intervalsOver25:intervals.filter(x=>x>25).length,
      observedP95:quantile(times,.95),observedMedian:median(times)}
    console.log(target,iteration+1,JSON.stringify(summary))
    return {target,iteration,summary,points,loaded,frames,inputs,durations}
  }finally{await ctx.close()}
}

try {
  for(let i=0;i<rounds;i++){
    for(const key of i%2 ? ['rnw','paper'] : targets)raw.push(await run(key,i))
  }
  const results={}
  for(const name of targets) {
    const list=raw.filter(x=>x.target===name)
    results[name]=Object.fromEntries(Object.keys(list[0].summary).map(k=>{
      const values=list.map(x=>x.summary[k])
      return [k,{median:median(values),min:Math.min(...values),max:Math.max(...values)}]
    }))
  }
  console.log(JSON.stringify({env,results}))
  await writeFile('build/raw.json',JSON.stringify({env,results,files,raw},null,2))
  await writeFile('build/summary.json',JSON.stringify({env,results,files},null,2))
}finally{await browser.close();server.close()}
