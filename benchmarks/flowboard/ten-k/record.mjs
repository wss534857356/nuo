// Deterministic capture of the live canvas. No cuts, synthetic board frames,
// screen chrome or post-produced zoom. Run --proof for a quick storyboard.
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {writeFile,mkdir,rename} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const proof=process.argv.includes('--proof'),fps=proof?8:60
const dir='build/'+(proof?'proof':'recording')
await mkdir(dir,{recursive:true})
const browser=await launch()
const page=await browser.newPage({offline:true,viewport:{width:1920,height:1080},deviceScaleFactor:1})
const cdp=await page.context().newCDPSession(page)
const mouse=page.mouse,keyboard=page.keyboard
const report={browser:browser.version(),fps,steps:[]}
const errors=[]
page.on('pageerror',e=>errors.push(String(e)))
page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
let encoder,done,frame=0,last,busy=false
const read=()=>page.evaluate(()=>cards.inspect())
const round=sec=>Math.max(1,Math.round(sec*fps))
async function save(bytes,repeat=1){
  for(let i=0;i<repeat;i++){
    frame++
    if(encoder&&!encoder.stdin.write(bytes))await once(encoder.stdin,'drain')
  }
}
async function capture(repeat=1){
  const {data}=await cdp.send('Page.captureScreenshot',{format:'png',optimizeForSpeed:true,fromSurface:true})
  last=Buffer.from(data,'base64')
  await save(last,repeat)
}
async function hold(sec){await capture(round(sec))}
async function mark(name,expected={}){
  const state=await read()
  for(const [key,val] of Object.entries(expected))assert.deepEqual(state[key],val,name+' '+key)
  assert.equal(state.count,10000)
  assert.deepEqual(errors,[])
  report.steps.push({name,frame,...state})
  await writeFile(dir+'/'+name+'.png',last)
  console.log(name, frame, state.visible+' cards',state.selected.length+' selected')
}
const ease=t=>t*t*t*(10+t*(-15+6*t))
let position=[592,787],alpha=1
async function pointer([x,y],pressed=busy,opacity=alpha){
  position=[x,y]
  await page.evaluate(([x,y,pressed,a])=>{
    const tip=document.querySelector('#tip')
    tip.style.transform='translate3d('+x+'px,'+y+'px,0) scale('+(pressed?.86:1)+')'
    tip.style.opacity=a
    tip.querySelector('circle').style.opacity=pressed?1:0
  },[x,y,pressed,opacity])
}
async function move(end,sec,bend=0){
  const n=round(sec),[x,y]=position
  for(let i=1;i<=n;i++){
    const t=ease(i/n)
    const p=[x+(end[0]-x)*t,y+(end[1]-y)*t+bend*Math.sin(Math.PI*t)]
    await mouse.move(...p)
    await pointer(p)
    await capture()
  }
}
async function press(down,delay=.13){
  busy=down
  if(down)await mouse.down()
  else await mouse.up()
  await pointer(position)
  await hold(delay)
}
async function fade(){
  const n=round(.32)
  for(let i=1;i<=n;i++){
    alpha=1-ease(i/n)
    await pointer(position,false,alpha)
    await capture()
  }
}
async function zoom(to,sec){
  // Same wheel handler as the interactive page, using exact floating-point
  // increments. Wait for the browser to apply each wheel event before capture.
  const n=round(sec),start=(await read()).scale
  let prior=start
  for(let i=1;i<=n;i++){
    const target=start*Math.pow(to/start,ease(i/n))
    await page.evaluate(([x,y,dy])=>{
      const canvas=document.querySelector('canvas')
      canvas.dispatchEvent(new WheelEvent('wheel',{clientX:x,clientY:y,deltaY:dy,bubbles:true,cancelable:true}))
    },[position[0],position[1],-500*Math.log(target/prior)])
    prior=target
    if(i%30===0||i===n){
      const actual=(await read()).scale
      assert.ok(Math.abs(actual-target)<1e-6)
    }
    await capture()
  }
}
async function captureDemo(){
  await page.goto(new URL('build/cards.html',import.meta.url).href)
  await page.waitForFunction(()=>window.cards?.ready||window.cards?.error)
  assert.equal(await page.evaluate(()=>cards.error),undefined)
  assert.equal(await page.locator('canvas').count(),1)
  await page.evaluate(()=>{
    // The browser's system pointer is excluded from screenshots.
    const cursor=document.createElement('div')
    cursor.id='tip'
    cursor.style.cssText='position:fixed;top:0;left:0;width:0;height:0;pointer-events:none;z-index:8;transform-origin:0 0;will-change:transform'
    cursor.innerHTML='<svg width="58" height="62" viewBox="-22 -22 58 62" style="position:absolute;left:-22px;top:-22px;overflow:visible"><circle r="20" fill="#12ac90" fill-opacity=".23" stroke="#168d7a" stroke-width="1.6"/><path d="M0 0 L1.6 29 L9.4 21 L15.3 33 L21.2 30 L15.1 18.6 L26 18.1 Z" fill="#102f2b" stroke="white" stroke-width="2.4" stroke-linejoin="round" style="filter:drop-shadow(0 2px 2px #13382f55)"/></svg>'
    document.body.append(cursor)
  })
  await mouse.move(...position)
  await pointer(position)
  await hold(.46)
  await mark('01-before',{title:'产品方案'})
  await move([769,666],.57,-12)
  await mouse.dblclick(...position)
  const input=page.locator('input')
  await input.waitFor({timeout:1500})
  assert.equal(await input.inputValue(),'产品方案')
  await pointer(position,true)
  await hold(.15)
  await move([911,731],.36,16)
  await mark('02-edit')
  for(const c of '发布计划'){
    await keyboard.insertText(c)
    await hold(.16)
  }
  await hold(.22)
  await keyboard.press('Enter')
  await hold(.54)
  await mark('03-renamed',{title:'发布计划'})
  await move([696,673],.47,21)
  await press(true)
  await move([1176,421.75],1.23,-49)
  await press(false,.38)
  await mark('04-moved')
  const afterSingle=await read()
  assert.ok(Math.hypot(afterSingle.center[0]-1200,afterSingle.center[1]-414.375)<1)
  await move([960,456.25],.54,18)
  await zoom(.75,1.92)
  await hold(.61)
  await mark('05-hundred',{visible:100})
  const before=await page.evaluate(()=>cards.items().map(c=>[c.x,c.y]))
  await move([192,191],.85,-69)
  await press(true,.10)
  await move([767,487],1.18,0)
  await mark('06-marquee')
  await press(false,.36)
  const selected=(await read()).selected
  assert.equal(selected.length,9)
  await mark('07-selected')
  await move([480,339],.57,32)
  await press(true,.18)
  await move([1440,841.5],1.68,-82)
  await press(false,.64)
  await mark('08-group',{visible:100,selected})
  const after=await page.evaluate(()=>cards.items().map(c=>[c.x,c.y]))
  for(let i=0;i<after.length;i++){
    const dx=after[i][0]-before[i][0],dy=after[i][1]-before[i][1]
    if(selected.includes(i))assert.ok(Math.abs(dx-1280)<1&&Math.abs(dy-670)<1)
    else assert.deepEqual([dx,dy],[0,0])
  }
  await keyboard.press('Escape')
  await move([960,540],.82,38)
  await fade()
  await zoom(.072,3.95)
  await hold(1.45)
  await mark('09-all',{visible:10000,selected:[],title:'发布计划'})
  const end=await read()
  for(const [x,y] of after){
    const px=x*end.scale+end.x,py=y*end.scale+end.y
    assert.ok(px>=108*end.scale&&px<=1920-108*end.scale&&py>=45*end.scale&&py<=1080-45*end.scale)
  }
  assert.equal(new Set(after.map(p=>p.join(','))).size,10000)
  assert.equal(await input.count(),0)
  report.frames=frame
  report.duration=frame/fps
  await writeFile(dir+'/checks.json',JSON.stringify(report,null,2)+'\n')
}
try{
  if(!proof){
    const args=['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate',String(fps),
      '-vcodec','png','-i','pipe:0','-an','-c:v','libx264','-crf','15','-preset','fast','-threads','4',
      '-vf','scale=out_color_matrix=bt709,format=yuv420p','-colorspace','bt709','-color_primaries','bt709',
      '-color_trc','bt709','-movflags','+faststart',dir+'/clip.mp4']
    encoder=spawn('ffmpeg',args,{stdio:['pipe','ignore','inherit'],windowsHide:true})
    done=once(encoder,'close')
  }
  await captureDemo()
  if(encoder){
    encoder.stdin.end()
    const [code]=await done
    assert.equal(code,0)
    const stats=JSON.parse(execFileSync('ffprobe',['-v','error','-of','json','-show_streams',dir+'/clip.mp4']))
    const [s]=stats.streams
    assert.deepEqual([stats.streams.length,s.width,s.height,s.codec_name,s.r_frame_rate,+s.nb_frames],
      [1,1920,1080,'h264',fps+'/1',frame])
    await rename(dir+'/clip.mp4','build/nuo-cards.mp4')
  }
  console.log(report.frames,'frames',report.duration,'seconds')
}finally{
  if(encoder&&!encoder.stdin.writableEnded)encoder.stdin.end()
  await browser.close()
}
