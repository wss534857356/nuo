import {fixture,htmlFor,dir} from './fixture.mjs'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {writeFile,mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
import os from 'node:os'
import {pathToFileURL} from 'node:url'
process.chdir(dir)
await mkdir('build',{recursive:true})
const data=await fixture()
await writeFile('build/input.json',JSON.stringify(data))
let browser
const smoke=process.argv.includes('--smoke')
const count=smoke?1:4,steps=smoke?3:16
const median=ns=>{const a=ns.toSorted((a,b)=>a-b);return (a[(a.length-1)>>1]+a[a.length>>1])/2}
const upper=ns=>ns.toSorted((a,b)=>a-b)[Math.ceil(ns.length*.95)-1]
const raw={cpu:os.cpus()[0].model,date:new Date().toISOString(),rounds:count,steps,hashes:data.hashes,runs:[]}

function install(){
 const card=document.querySelector('[data-testid=card-c]')
 const undo=document.querySelector('[data-testid=undo]')
 const root=document.querySelector('#app')
 const total=root.children.length
 // Full commits replace SVG children while retained gestures update them in place.
 const edges=[...document.querySelectorAll('[data-testid^=edge-]')]
 const paths=()=>edges.map(e=>e.querySelector('path').getAttribute('d'))
 const original=paths()
 const center=()=>{const r=card.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}
 const cards=[...document.querySelectorAll('[data-testid^=card-]')]
 const visible=cards.filter(c=>{const b=c.getBoundingClientRect();return b.right>0&&b.left<innerWidth&&b.top<innerHeight&&b.bottom>74})
 const trace=window.events=[], start=center()
 let current,done,tracking=false
 window.read=()=>current?new Promise((ok,no)=>{
   const timer=setTimeout(()=>no(Error(JSON.stringify({current,total,count:root.children.length,trace:trace.length,center:center(),
     changes:paths().map((d,i)=>d!==last[i]),undo:undo.disabled}))),3500)
   done=value=>{clearTimeout(timer);ok(value)}
 }):trace.at(-1)
 // Stamp a real dispatched event before Nuo handles it. MutationObserver sees
 // either the synchronous mutation or its Worker echo, in the same document.
 for(const kind of ['pointerdown','pointermove','pointerup']){
   window.addEventListener(kind,e=>{
     if(kind==='pointerdown')tracking=e.target===card
     if(!tracking)return
     if(kind==='pointerup')tracking=false
     if(current)throw Error('Inputs overlapped')
     current={kind,x:e.clientX,y:e.clientY,at:performance.now()}
   },true)
 }
 let last=original
 function changed(){
   if(!current)return
   const {kind,x,y,at}=current
   const observed=performance.now()
   if(kind==='pointerdown' && root.children.length!==total+1)return
   if(kind==='pointerup' && (undo.disabled || root.children.length!==total))return
   const [a,b]=center()
   if(Math.abs(x-a)>1||Math.abs(y-b)>1)return
   const positioned=performance.now()
   const next=paths()
   if(kind==='pointermove' && next.some((d,i)=>d===last[i]))throw Error('link lagged')
   last=next
   const result={kind,dom:observed-at,box:positioned-at,x:a,y:b,preview:!!card.style.transform}
   current=null; trace.push(result)
   if(done){done(result);done=null}
 }
 const observer=new MutationObserver(changed)
 observer.observe(root,{childList:true})
 observer.observe(card,{attributes:true,attributeFilter:['style']})
 observer.observe(undo,{attributes:true,attributeFilter:['disabled']})
 window.restored=()=>undo.disabled && center().every((v,i)=>Math.abs(v-start[i])<.05) &&
   paths().every((d,i)=>d===original[i])
 return {total,cards:cards.length,visible:visible.length,edges:edges.length,start}
}

async function run(engine,mode,all,round){
 const page=await browser.newPage({viewport:all?{width:4160,height:1760}:{width:1140,height:740},offline:true,deviceScaleFactor:1})
 const errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 page.setDefaultTimeout(12000)
 try {
   const fixtureFile='build/'+engine+'-'+mode+'.html'
   await writeFile(fixtureFile,htmlFor(data,engine,mode))
   await page.goto(pathToFileURL(fixtureFile).href)
   await page.locator('#app[data-ready=true][data-render='+engine+']').waitFor()
   await page.evaluate(()=>document.fonts.ready)
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
   const info=await page.evaluate(install)
   assert.equal(info.cards,mode==='culled'?15:200)
   assert.equal(info.visible,all?200:15)
   assert.equal(info.edges,3)
   const [x,y]=info.start.map(Math.round)
   async function track(n){
     const samples=[]
     const read=async kind=>{
       const entry=await page.evaluate(()=>window.read())
       assert.equal(entry.kind,'pointer'+kind)
       samples.push(entry)
     }
     await page.mouse.move(x,y)
     await page.mouse.down()
     await read('down')
     for(let i=1;i<=n;i++){
       await page.mouse.move(x+i*2,y+Math.round(8*Math.sin(i/3)))
       await read('move')
       assert.equal(samples.at(-1).preview,mode!=='full')
       assert.ok(Math.abs(samples.at(-1).x-x-i*2)<1)
     }
     await page.mouse.up()
     await read('up')
     await page.getByTestId('undo').click()
     await page.waitForFunction(()=>window.restored())
     return samples
   }
   await track(3)
   const samples=await track(steps)
   assert.deepEqual(errors,[])
   assert.deepEqual(await page.locator('.ui-notice:visible').allTextContents(),[])
   const id=[engine,mode,all?'all':'viewport'].join('/')
   console.log(round,id,info.total,'nodes',samples[0].box.toFixed(2),median(samples.slice(1,-1).map(v=>v.box)).toFixed(2),samples.at(-1).box.toFixed(2))
   raw.runs.push({engine,mode,all,round,info,samples})
   await writeFile('build/progress.json',JSON.stringify(raw))
 } finally{await page.close()}
}

try{
 const plans=[['full',false],['local',false],['culled',false],['full',true],['local',true]]
 for(let i=0;i<count;i++){
   for(const [mode,all] of (i%2?[...plans].reverse():plans)){
     browser=await launch()
     raw.browser??=browser.version()
     for(const engine of ((i===0||i===3)?['main','worker']:['worker','main'])){
       try{await run(engine,mode,all,i+1)}
       catch(e){
         if(!/Target crashed|Page crashed/.test(e.message))throw e
         console.warn('Retrying in a fresh browser',engine,mode,all)
         await browser.close()
         browser=await launch()
         await run(engine,mode,all,i+1)
       }
     }
     await browser.close()
   }
 }
 const result={viewport:{},all:{}}
 for(const [key,all] of [['viewport',false],['all',true]]){
   for(const engine of ['main','worker']){
     const group=result[key][engine]={}
     for(const mode of (all?['full','local']:['full','local','culled'])){
       const rows=raw.runs.filter(r=>r.engine===engine && r.mode===mode && r.all===all)
       assert.equal(rows.length,count)
       const points=rows.flatMap(r=>r.samples.slice(1,-1))
       const by=(kind,field)=>rows.map(r=>kind==='move'?median(r.samples.slice(1,-1).map(p=>p[field])):r.samples.at(kind==='down'?0:-1)[field])
       const f=n=>+n.toFixed(3)
       group[mode]={down:f(median(by('down','box'))),move:f(median(by('move','box'))),up:f(median(by('up','box'))),
          moveP95:f(upper(points.map(p=>p.box))),domOnly:f(median(by('move','dom'))),n:points.length,
          over16:points.filter(p=>p.box>1000/60).length}
     }
   }
 }
 if(!smoke){
   const {runs,...info}=raw
   const header=JSON.stringify(info,null,2).slice(0,-2)
   await writeFile('results.json',header+',\n  "runs": [\n'+runs.map(r=>'    '+JSON.stringify(r)).join(',\n')+'\n  ]\n}\n')
   await writeFile('summary.json',JSON.stringify(result,null,2)+'\n')
 }
 console.log(JSON.stringify(result))
}finally{await browser?.close()}
