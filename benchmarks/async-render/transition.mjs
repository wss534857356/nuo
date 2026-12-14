// Separate diagnostic. Do not modify the synchronous A/B fixture or its data.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {chromium}=createRequire(new URL('../../runtime/package.json',import.meta.url))('playwright-core')
const dist='../../runtime/dist/counter/'
const read=name=>readFile(dist+name,'utf8')
const sha=code=>createHash('sha256').update(code).digest('hex')
const escape=code=>code.replace(/<\/script/gi,'<\\/script')
const host=await read('web/host.js')
const template=await read('worker.html')
const old='<script type="application/octet-stream" data-module="app.js">'+escape(await read('web/app.js'))+'</script>'
assert.ok(template.includes(old) && template.includes('<script data-nuo-entry="worker">'+escape(host)+'</script>'))

function business(){
  const {React:R,components:{Window,Text,Stack,Button}}=globalThis.Nuo
  const h=R.createElement
  const now=()=>performance.timeOrigin+performance.now()
  const trace={worker:typeof WorkerGlobalScope!=='undefined',work:0,attempts:0,first:0,last:0,urgent:0}
  function Part({index}) {
    if(index===0) { trace.attempts++; trace.first ||= now() }
    const until=performance.now()+1
    while(performance.now()<until) {} // one small, synchronous work unit
    trace.work++
    if(index===999) trace.last=now()
    return h(Stack,{width:2,height:2,absolute:true,left:3*(index%100),top:180+3*Math.floor(index/100),background:'#097664'})
  }
  const List=R.memo(function List({slow}) {
    return slow ? Array.from({length:1000},(_,index)=>h(Part,{key:index,index})) : null
  })
  function Status({slow,fast}) {
    return h(Stack,{height:60,align:'start'},
      h(Text,{testId:'status',width:200,height:24},slow+'/'+fast),
      h(Text,{testId:'trace',width:550,height:20,top:25,absolute:true,fontSize:10},JSON.stringify(trace)))
  }
  function App(){
    const [slow,setSlow]=R.useState(0),[fast,setFast]=R.useState(0)
    return h(Window,{title:'Nuo · 分时更新'},
      h(Button,{testId:'slow',height:48,onPress:()=>R.startTransition(()=>setSlow(1))},'开始列表'),
      h(Button,{testId:'urgent',height:48,onPress:()=>{trace.urgent=now();setFast(1)}},'立即更新'),
      h(List,{slow}),h(Status,{slow,fast}))
  }
  globalThis.Nuo.start(App,{id:'transition-test',title:'Nuo',api:1,width:600,height:320,minWidth:1,minHeight:1})
}
const app='('+business.toString()+')()'
const html=template.replace(old,()=>'<script type="application/octet-stream" data-module="app.js">'+escape(app)+'</script>')
const browser=await chromium.launch({headless:true,args:['--mute-audio'],...(process.env.NUO_BROWSER?
  {executablePath:process.env.NUO_BROWSER}:{channel:'msedge'})})
const result={utc:new Date().toISOString(),browser:browser.version(),host:sha(host),app:sha(app),children:1000,runs:[]}
try {
  for(let i=0;i<3;i++){
    const page=await browser.newPage({viewport:{width:600,height:320},offline:true})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    page.setDefaultTimeout(9000)
    await page.setContent(html)
    await page.getByTestId('status').waitFor()
    assert.equal(await page.locator('#app').getAttribute('data-render'),'worker')
    await page.evaluate(()=>{
      const now=()=>performance.timeOrigin+performance.now()
      const root=document.querySelector('#app')
      const snapshot=()=>{
        const status=document.querySelector('[data-testid=status]').textContent
        if(window.events.at(-1)?.status===status)return
        window.events.push({status,observed:now(),...JSON.parse(document.querySelector('[data-testid=trace]').textContent)})
      }
      window.events=[]
      snapshot()
      new MutationObserver(snapshot).observe(root,{childList:true,characterData:true,subtree:true})
      document.addEventListener('click',e=>{
        if(e.isTrusted && e.target.closest('[data-testid=urgent]')) window.submitted=now()
      },true)
    })
    await page.getByTestId('slow').click()
    await delay(120)
    await page.getByTestId('urgent').click()
    await page.waitForFunction(()=>window.events.at(-1).status==='1/1')
    const run=await page.evaluate(()=>({events:window.events,submitted:window.submitted}))
    assert.deepEqual(errors,[])
    assert.deepEqual(run.events.map(e=>e.status),['0/0','0/1','1/1'])
    const [,urgent,final]=run.events
    assert.ok(run.events.every(e=>e.worker))
    assert.ok(urgent.work>0 && urgent.first<run.submitted && run.submitted<=urgent.urgent+1)
    assert.ok(urgent.urgent<=urgent.observed+1 && urgent.observed<final.last && urgent.last===0)
    assert.ok(final.work>=1000 && final.work>urgent.work) // a transition may restart
    run.toUrgentDOM=urgent.observed-run.submitted
    run.remainingWorkMs=final.last-urgent.observed
    console.log('Worker',i+1,'urgent DOM ms',run.toUrgentDOM,'work at urgent/final',urgent.work,final.work)
    result.runs.push(run)
    await page.close()
  }
  await writeFile('transition-results.json',JSON.stringify(result,null,2)+'\n')
} finally { await browser.close() }
