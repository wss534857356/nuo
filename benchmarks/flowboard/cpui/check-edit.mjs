import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {fileURLToPath} from 'node:url'
import {writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const b=await launch()
const report={browser:b.version(),modes:[],all:0,readBack:0}
try{
  const p=await b.newPage({viewport:{width:1440,height:900},offline:true})
  const errors=[]
  p.setDefaultTimeout(10000)
  p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
  p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  await p.addInitScript(()=>{
    window.nativeTextCalls=0
    for(const proto of [CanvasRenderingContext2D.prototype,OffscreenCanvasRenderingContext2D.prototype]){
      for(const name of ['measureText','fillText','strokeText'])proto[name]=function(){
        window.nativeTextCalls++
        throw Error('Unexpected host text rendering via '+name)
      }
    }
    window.peakEditors=0
    new MutationObserver(()=>{
      window.peakEditors=Math.max(peakEditors,document.querySelectorAll('#stage input, #stage textarea, #stage [contenteditable]').length)
    }).observe(document,{childList:true,subtree:true})
  })
  const url=new URL('./build/index.html',import.meta.url)
  await p.goto(url.href+'?viewport')
  const field=p.locator('#card-editor'),mouse=p.mouse
  const wait=async()=>{
    await p.waitForFunction(()=>experiment.error||experiment.last)
    const data=await p.evaluate(()=>experiment)
    assert.equal(data.error,undefined)
    assert.equal(data.last.cards,200)
    const r=await p.locator('canvas').boundingBox()
    const at=(x,y)=>[r.x+(x*data.scale+data.ox)*r.width/1140,r.y+(y*data.scale+data.oy)*r.height/740]
    return {data,at,center:at(data.last.x,data.last.y)}
  }
  const noField=async()=>assert.equal(await field.count(),0)
  const open=async point=>{
    await mouse.dblclick(...point)
    return await field.inputValue()
  }
  const check=async(point,value)=>{
    assert.equal(await open(point),value)
    await field.press('Escape')
    await noField()
  }
  const state=await wait()
  await noField()
  assert.equal(await open(state.center),'产品方案')
  assert.deepEqual(await field.evaluate(e=>[e.selectionStart,e.selectionEnd]),[0,4])
  const cdp=await p.context().newCDPSession(p)
  const before=await p.evaluate(()=>experiment.last.revision)
  await cdp.send('Input.imeSetComposition',{text:'sheji',selectionStart:5,selectionEnd:5})
  await field.evaluate(e=>e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true})))
  assert.equal(await field.inputValue(),'sheji')
  await cdp.send('Input.insertText',{text:'设计评审'})
  assert.equal(await field.inputValue(),'设计评审')
  assert.equal(await p.evaluate(()=>experiment.last.revision),before)
  await p.screenshot({path:'build/editing.png',fullPage:true})
  await field.press('Enter')
  await noField()
  assert.equal(await p.evaluate(()=>experiment.last.revision),before+1)
  await check(state.center,'设计评审')
  await p.keyboard.press('Control+z')
  await check(state.center,'产品方案')
  await open(state.center)
  await field.fill('应该取消')
  await field.press('Escape')
  await check(state.center,'产品方案')
  const long='需求评审 · 这是一条需要完整保留的卡片标题'
  await open(state.center)
  await field.fill(long)
  await mouse.click(...state.at(18,80))
  await check(state.center,long)
  for(const mode of ['rustgpu','cpui','skcpu','skgpu','wgpu']){
    await p.click('[data-mode='+mode+']')
    const {center,data}=await wait()
    assert.equal(data.mode,mode)
    await check(center,long)
    await open(center)
    await field.fill('标题 '+mode)
    await field.press('Enter')
    await check(center,'标题 '+mode)
    await p.keyboard.press('Control+z')
    await check(center,long)
    report.modes.push(mode)
  }
  await mouse.move(...state.center)
  await mouse.down()
  const count=await p.evaluate(()=>experiment.text.labels)
  const moved=state.at(640,406)
  await mouse.move(...moved,{steps:7})
  assert.equal(await p.evaluate(()=>experiment.last.changed),3)
  assert.equal(await p.evaluate(()=>experiment.text.labels),count)
  await mouse.up()
  await check(moved,long)
  await p.keyboard.press('Control+z')
  await check(state.center,long)
  await p.keyboard.press('Control+z')
  await check(state.center,'产品方案')
  await p.check('#overview')
  const all=await wait()
  assert.equal(all.data.width,4160)
  const names=new Map(),originals=new Set()
  const point=i=>all.at(150+(i%16)*260,170+Math.floor(i/16)*112)
  // Exercise each actual hit target, including the 195 extra fixture cards.
  for(let i=0;i<200;i++){
    originals.add(await open(point(i)))
    const id=await field.getAttribute('data-card')
    assert.ok(!names.has(id),'duplicate hit '+id)
    const value='白板'+String(i+1).padStart(3,'0')+'号'
    names.set(id,value)
    await field.fill(value)
    await field.press('Enter')
    await noField()
    report.all++
    if(report.all%50===0)console.log('edited',report.all)
  }
  assert.equal(originals.size,200)
  report.cache=await p.evaluate(()=>experiment.last.paint.cache)
  assert.ok(report.cache.generations>1,'atlas did not repack')
  assert.ok(report.cache.assets<=241)
  await p.screenshot({path:'build/all-edited.png',fullPage:true})
  for(let i=0;i<200;i++){
    const value=await open(point(i))
    const id=await field.getAttribute('data-card')
    assert.equal(value,names.get(id))
    await field.press('Escape')
    report.readBack++
    if(report.readBack%50===0)console.log('verified',report.readBack)
  }
  await p.uncheck('#overview')
  await wait()
  await check(state.center,names.get('c'))
  await p.screenshot({path:'build/edited.png',fullPage:true})
  report.text=await p.evaluate(()=>({nativeTextCalls,peakEditors,...experiment.text}))
  assert.equal(report.text.peakEditors,1)
  assert.equal(report.text.nativeTextCalls,0)
  await noField()
  assert.deepEqual(errors,[])
  await writeFile('build/edit-checks.json',JSON.stringify(report,null,2)+'\n')
  console.log(report)
}finally{await b.close()}
