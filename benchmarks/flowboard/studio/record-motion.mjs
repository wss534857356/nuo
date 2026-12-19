// Drive the interactive page, advancing its frame callbacks at fixed intervals.
// No captured canvas bitmap is scaled or warped to simulate motion.
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
await mkdir('build',{recursive:true})
const source=new URL('../../../runtime/nuo-renderer/studio/build/index.html',import.meta.url)
const fps=60
const browser=await launch()
const page=await browser.newPage({viewport:{width:1280,height:820},deviceScaleFactor:1,offline:true,reducedMotion:'no-preference'})
const cdp=await page.context().newCDPSession(page)
const movie='build/studio-motion.mp4'
const encoder=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate',String(fps),
  '-vcodec','png','-i','pipe:0','-an','-c:v','libx264','-preset','fast','-crf','15','-threads','4',
  '-vf','scale=out_color_matrix=bt709,format=yuv420p','-colorspace','bt709','-color_primaries','bt709',
  '-color_trc','bt709','-movflags','+faststart',movie],{windowsHide:true,stdio:['pipe','ignore','inherit']})
const closed=once(encoder,'close')
const mouse=page.mouse
const errors=[],story=[]
page.on('pageerror',e=>errors.push(e.message))
let x=778,y=505,pressed=false,frames=0,image
const inspect=()=>page.evaluate(()=>studio.inspect())
async function next(repeat=1){
  const running=await page.evaluate(args=>window.advance(args),[x+70,y+40,pressed])
  image=Buffer.from((await cdp.send('Page.captureScreenshot',{format:'png',optimizeForSpeed:true})).data,'base64')
  for(let i=0;i<repeat;i++){
    frames++
    if(!encoder.stdin.write(image))await once(encoder.stdin,'drain')
  }
  return running
}
async function hold(n){
  for(let i=0;i<n;i++){
    if(!(await next())){
      if(i+1<n)await next(n-i-1)
      break
    }
  }
}
async function go(u,v,n=22,curve=0){
  const [a,b]=[x,y]
  for(let i=1;i<=n;i++){
    const t=.5-.5*Math.cos(Math.PI*i/n)
    x=a+(u-a)*t;y=b+(v-b)*t+Math.sin(t*Math.PI)*curve
    await mouse.move(x+70,y+40)
    await next()
  }
}
async function press(down){
  pressed=down
  if(down)await mouse.down()
  else await mouse.up()
  await hold(5)
}
async function click(u,v,n=20){
  await go(u,v)
  await press(true)
  await press(false)
  await hold(n)
}
async function mark(key){
  const s=await inspect()
  assert.deepEqual(errors,[])
  story.push({key,frame:frames,tab:s.tab,submitted:s.frames})
  console.log(key,frames)
  await writeFile('build/motion-'+key+'.png',image)
  return s.page
}
try{
  await page.goto(source.href+'?temporary&mode=webgpu')
  await page.waitForFunction(()=>studio.ready||studio.error)
  assert.equal(await page.evaluate(()=>studio.backend),'webgpu')
  await page.waitForTimeout(150)
  await page.evaluate(fps=>{
    const cursor=document.createElement('div')
    cursor.style.cssText='position:fixed;left:0;top:0;width:0;height:0;z-index:9;pointer-events:none;transform-origin:0 0'
    cursor.innerHTML='<svg width="50" height="50" viewBox="-17 -17 50 50" style="position:absolute;left:-17px;top:-17px;overflow:visible"><circle r="16" fill="#007aff" fill-opacity=".2" stroke="#007aff" stroke-width="1.2"/><path d="M0 0 L1 23 L7 17 L12 27 L17 24 L12 15 L21 15 Z" fill="#1c1c20" stroke="white" stroke-width="2" stroke-linejoin="round" style="filter:drop-shadow(0 2px 2px #10234245)"/></svg>'
    document.body.append(cursor)
    let id=0,time=performance.now()
    const pending=new Map()
    window.requestAnimationFrame=fn=>{pending.set(++id,fn);return id}
    window.cancelAnimationFrame=id=>pending.delete(id)
    Object.defineProperty(performance,'now',{value:()=>time})
    window.advance=([x,y,d])=>{
      cursor.style.transform='translate('+x+'px,'+y+'px) scale('+(d?.82:1)+')'
      cursor.querySelector('circle').style.opacity=Number(d)
      time+=1000/fps
      const callbacks=[...pending.values()]
      pending.clear()
      for(const callback of callbacks)callback(time)
      return pending.size>0
    }
  },fps)
  await hold(36)
  await go(575,378)
  await press(true)
  await go(693,417,40,-38)
  await press(false)
  assert.equal((await mark('lift')).x,688)
  await hold(16)
  await click(891,32,24)
  await click(804,32,32)
  assert.equal((await mark('overview')).visible,200)
  await click(804,32,20)
  await click(327,32,25)
  await go(306,296)
  await press(true)
  await go(425,296,24)
  await press(false)
  await click(988,32,12)
  await click(904,32,12)
  await click(314,630,23)
  assert.equal((await mark('checked')).checked,2)
  await go(516,480)
  await mouse.wheel(0,190);await hold(30)
  await mouse.wheel(0,-190);await hold(26)
  await click(446,32,26)
  await go(319,467)
  await press(true);await press(false)
  assert.equal((await mark('like')).liked,1)
  await hold(13)
  await click(788,467,15)
  await click(1060,448,15)
  await click(410,467,20)
  assert.equal((await mark('thread')).view,'thread')
  await click(280,114,14)
  await click(1045,32,24)
  assert.equal((await mark('composer')).view,'compose')
  await go(533,96)
  await press(true)
  await go(533,194,14)
  await press(false)
  await hold(23)
  await go(478,326,22)
  for(const letter of '下次去海边，带上画板。'){
    await page.keyboard.insertText(letter)
    await hold(5)
  }
  await click(748,556,25)
  assert.equal((await mark('posted')).latest,'下次去海边，带上画板。')
  await go(885,604)
  await hold(40)
  await writeFile('build/story.json',JSON.stringify({frames,fps,story},null,2))
}finally{
  encoder.stdin.end()
  await browser.close()
  assert.equal((await closed)[0],0)
}
const info=JSON.parse(execFileSync('ffprobe',['-v','error','-of','json','-show_streams',movie])).streams[0]
assert.equal(+info.nb_frames,frames)
console.log(info.width,info.height,info.duration,frames)
