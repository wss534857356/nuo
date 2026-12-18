// node bench.mjs [--smoke] [--count 10000] [--resume]
// A single-count run always goes to the smoke file. Resume only after failure.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {readFile,writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {monitor} from '../cpui/memory.mjs'
import {modes,backends,sizes,steps,batches,schedule,checkRun,summarize} from './verify.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {values:args}=parseArgs({options:{smoke:{type:'boolean'},resume:{type:'boolean'},count:{type:'string'}}})
const smoke=!!args.smoke||args.count!==undefined
const counts=args.count===undefined?sizes:[Number(args.count)]
assert.ok(counts.every(n=>sizes.includes(n)),'--count accepts 1000, 5000 or 10000')
const viewport={width:1440,height:900}
const progress='build/progress.json',output=smoke?'build/smoke.json':'results.json'
const jobs=schedule(counts,smoke)
const files=new Map(),sha=data=>createHash('sha256').update(data).digest('hex')
for(const name of ['rustgpu','wgpu','pixi']){
  const path='/'+name+'.html'
  files.set(path,await readFile('build'+path))
}
const sources=Object.fromEntries([...files].map(([name,data])=>[name,sha(data)]))
for(const name of ['bench.mjs','verify.mjs','../cpui/memory.mjs'])sources[name]=sha(await readFile(name))
const config={smoke,counts,modes,steps,batches,viewport,dpr:1,sources,
  sampleFields:['ms','visible','changed','painted'],cpu:os.cpus()[0].model,os:os.release()}
const report=args.resume?JSON.parse(await readFile(progress,'utf8')):{
  ...config,started:new Date().toISOString(),runs:[],
}
if(args.resume){
  assert.equal(report.status,'failed','Only a failed run can resume')
  for(const [key,value] of Object.entries(config))assert.deepEqual(report[key],value,'Changed '+key)
  assert.ok(report.runs.length<=jobs.length)
  report.runs.forEach((r,i)=>checkRun(r,jobs[i],report.runs.slice(0,i)))
  delete report.error
}
const server=createServer((req,res)=>{
  const body=files.get(req.url.split('?')[0])
  if(!body){res.writeHead(404);res.end();return}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'})
  res.end(body)
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port

async function measureView(page,cdp,counter,view){
  const {mouse,keyboard}=page
  const canvas=page.locator('#stage canvas')
  const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
  const button=async id=>{
    const b=await page.locator('#'+id).boundingBox()
    assert.ok(b,'Missing button '+id)
    await mouse.click(b.x+b.width/2,b.y+b.height/2)
  }
  // Read snapshots only at operation boundaries. Timings come from the page's
  // event-to-submit log, never from automation delays, polling or screenshots.
  let cursor=await page.evaluate(()=>lab.log.length)
  async function take(op,n=1){
    const read=()=>page.evaluate(from=>({
      error:lab.error,state:lab.inspect(),log:lab.log.slice(from),
    }),cursor)
    let data=await read()
    if(!data.error&&data.log.filter(e=>e.op===op).length<n){
      // A React commit may complete in the next task. Do not guess a delay.
      const ack=await page.waitForFunction(({cursor,op,n})=>
        lab.error||lab.log.slice(cursor).filter(e=>e.op===op).length>=n,{cursor,op,n},{timeout:4000})
      await ack.dispose()
      data=await read()
    }
    assert.equal(data.error,undefined)
    cursor+=data.log.length
    const matches=data.log.filter(e=>e.op===op)
    assert.equal(matches.length,n,op+' events: '+data.log.map(e=>e.op))
    const samplesFor=key=>data.log.filter(e=>e.op===key).map(e=>[e.ms,e.visible,e.changed,e.painted])
    return {state:data.state,samples:samplesFor(op),down:samplesFor('down'),drop:samplesFor('drop')}
  }
  async function reset(){
    await button(view)
    return (await take(view)).state
  }
  async function gesture(op,start,n){
    const b=await canvas.boundingBox()
    const [cx,cy]=op==='drag'?start.center:[570,370]
    const x=b.x+b.width*cx/1140,y=b.y+b.height*cy/740
    if(op==='pan'){
      await canvas.focus()
      await keyboard.down('Space')
    }
    await mouse.move(x,y)
    await mouse.down()
    const first=await counter.sample()
    for(let i=1;i<=n;i++){
      if(op==='pan')await mouse.move(x-3*i,y+2*i)
      else await mouse.move(x+3*i,y+6*Math.sin(i/3))
    }
    const last=await counter.sample()
    await mouse.up()
    if(op==='pan')await keyboard.up('Space')
    assert.equal(first.pid,last.pid)
    return {...await take(op,n),cpuMs:last.cpuMs-first.cpuMs}
  }
  async function zoom(n){
    const b=await canvas.boundingBox()
    await mouse.move(b.x+b.width/2,b.y+b.height/2)
    let peak
    for(let i=0;i<n;i++){
      await mouse.wheel(0,i<n/2?-28:28)
      // Wheel dispatch may return before the page handles it. An explicit
      // acknowledgement prevents coalescing into a different zoom trajectory.
      const ack=await page.waitForFunction(index=>lab.error||lab.log.length>index,cursor+i,{timeout:4000})
      await ack.dispose()
      if(i+1===n/2)peak=await page.evaluate(()=>lab.inspect())
    }
    return {...await take('zoom',n),peak}
  }
  async function sequence(n,repetitions){
    const start=await reset()
    const drag=await gesture('drag',start,n)
    await button('undo')
    const restored=(await take('undo')).state
    const pan=await gesture('pan',await reset(),n)
    await reset()
    const wheel=await zoom(n)
    await reset()
    const batch=[],undo=[],changes=[],restores=[]
    for(let i=0;i<repetitions;i++){
      await button('batch')
      const changed=await take('batch')
      await button('undo')
      const undone=await take('undo')
      batch.push(...changed.samples)
      undo.push(...undone.samples)
      changes.push(changed.state)
      restores.push(undone.state)
    }
    return {
      down:drag.down,drag:drag.samples,drop:drag.drop,pan:pan.samples,zoom:wheel.samples,batch,undo,
      dragCpu:drag.cpuMs,panCpu:pan.cpuMs,
      states:{start,drag:drag.state,restored,pan:pan.state,peak:wheel.peak,zoom:wheel.state,changes,restores},
    }
  }
  await sequence(4,1)
  await settle()
  await cdp.send('HeapProfiler.collectGarbage')
  await settle()
  const warm=await counter.sample()
  const data=await sequence(steps,batches)
  return {warm,end:await counter.sample(),...data}
}

async function sample(job){
  const {mode,count}=job
  const browser=await launch()
  let counter
  try{
    report.browser??=browser.version()
    assert.equal(browser.version(),report.browser,'Browser changed')
    const page=await browser.newPage({viewport,deviceScaleFactor:1})
    page.setDefaultTimeout(30000)
    const errors=[],requests=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())})
    const url=origin+'/'+(mode.startsWith('pixi')?'pixi':mode)+'.html?measure&mode='+mode+'&count='+count
    await page.goto(url)
    await page.waitForFunction(()=>window.lab?.ready||window.lab?.error)
    const start=await page.evaluate(()=>({
      mode:lab.mode,count:lab.count,backend:lab.backend,error:lab.error,inputs:lab.inputs,
    }))
    assert.equal(start.error,undefined)
    assert.deepEqual([start.mode,start.count],[mode,count])
    assert.equal(start.backend,backends[mode],'Unexpected renderer or fallback')
    assert.ok(start.inputs&&Object.keys(start.inputs).length)
    report.inputs??=start.inputs
    assert.deepEqual(start.inputs,report.inputs,'Board inputs changed')
    const cdp=await page.context().newCDPSession(page)
    counter=await monitor(browser,page)
    // Always sample near first. It should not inherit a warmed 10k overview.
    const near=await measureView(page,cdp,counter,'near')
    const all=await measureView(page,cdp,counter,'fit')
    assert.equal(await page.evaluate(()=>lab.backend),start.backend,'Renderer changed')
    assert.deepEqual(requests,[url])
    assert.deepEqual(errors,[])
    return {...job,backend:start.backend,near,all}
  }finally{
    counter?.dispose()
    await browser.close()
  }
}

function save(){
  const header=JSON.stringify({...report,runs:undefined},null,2).slice(0,-2)
  return writeFile(output,header+',\n  "runs": [\n'+
    report.runs.map(r=>'    '+JSON.stringify(r)).join(',\n')+'\n  ]\n}\n')
}
const checkpoint=()=>writeFile(progress,JSON.stringify(report))
try{
  report.status='running'
  await checkpoint()
  for(const job of jobs.slice(report.runs.length)){
    const row=await sample(job)
    checkRun(row,job,report.runs)
    report.runs.push(row)
    await checkpoint()
    console.log(report.runs.length+'/'+jobs.length,job.count,job.mode,job.round)
  }
  report.summary=summarize(report)
  report.status='passed'
  report.finished=new Date().toISOString()
  await save()
  await checkpoint()
  console.log(output,report.summary)
}catch(error){
  report.status='failed'
  report.error={job:jobs[report.runs.length],message:error.message}
  await checkpoint()
  throw error
}finally{server.close()}
