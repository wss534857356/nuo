import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createHash} from 'node:crypto'
import {createInterface} from 'node:readline'
import {mkdir,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
await mkdir('build',{recursive:true})
const file=new URL('../../../runtime/nuo-renderer/studio/build/index.html',import.meta.url)
const steps=[]
async function exercise(name,tick){
  const click=async(x,y)=>{
    await tick(['down',x,y])
    return tick(['up',x,y])
  }
  const idle=async()=>{
    let s
    for(let i=0;i<75;i++){
      s=await tick([])
      if(!s.animating)break
    }
    assert.equal(s.animating,false,'motion did not settle')
    assert.equal((await tick([])).frames,s.frames,'idle submit')
    return s
  }
  const initial=await idle()
  const hover=await tick(['move',570,376])
  assert.ok(hover.animating&&hover.frames>initial.frames)
  const midway=await click(804,32)
  assert.ok(midway.animating&&midway.page.scale>0.25&&midway.page.scale<1)
  const reversed=await click(804,32)
  assert.ok(reversed.page.scale>midway.page.scale&&reversed.page.scale<1)
  assert.equal((await idle()).page.scale,1)
  assert.ok((await click(328,32)).animating)
  assert.ok((await click(442,32)).animating)
  assert.ok((await click(328,32)).animating)
  const doc=await idle()
  assert.equal(doc.tab,1)
  const checked=await click(314,630)
  assert.ok(checked.animating&&checked.page.checked===doc.page.checked+1)
  const finished=await idle()
  assert.ok(finished.frames>checked.frames+3)
  const scroll=await tick(['wheel',400,400,130])
  assert.ok(scroll.page.scroll>0&&scroll.page.scroll<130)
  assert.equal((await idle()).page.scroll,130)
  await click(446,32)
  await idle()
  const like=await click(319,467)
  assert.ok(like.animating&&like.page.liked===1)
  assert.equal((await click(319,467)).page.liked,0)
  await idle()
  const post=await click(1048,32)
  assert.ok(post.animating&&post.page.view==='compose')
  await idle()
  await tick(['text','海湾'])
  await tick(['down',530,96])
  await tick(['move',530,145])
  await tick(['up',530,145])
  assert.equal((await idle()).page.view,'compose')
  await tick(['down',530,96])
  await tick(['move',530,256])
  await tick(['up',530,256])
  assert.equal((await idle()).page.view,'feed')
  assert.equal((await click(1048,32)).page.draft,'海湾')
  await idle()
  await tick(['key','Escape'])
  await idle()
  const disabled=await click(577,32)
  assert.ok(!disabled.animating&&!disabled.motion)
  const steady=await click(222,32)
  assert.ok(steady.tab===0&&!steady.animating)
  const fit=await click(804,32)
  assert.ok(fit.page.visible===200&&!fit.animating)
  await click(577,32)
  const near=await click(804,32)
  assert.ok(near.motion&&near.animating)
  const reduced=await tick([],true)
  assert.ok(!reduced.motion&&!reduced.animating&&reduced.page.scale===1)
  steps.push({name,midway:midway.page.scale,reversed:reversed.page.scale,checkFrames:finished.frames-checked.frames,
    scroll:scroll.page.scroll,frames:reduced.frames})
}

const child=spawn(fileURLToPath(new URL('nuo-studio.exe',file)),['--probe'],{windowsHide:true,stdio:['pipe','pipe','inherit'],timeout:80000})
const done=once(child,'close')
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
try{
  assert.equal(JSON.parse((await lines.next()).value).backend,'Dx12')
  await exercise('DX12',async(event,reduced=false)=>{
    child.stdin.write(JSON.stringify({event,dt:1000/60,reduced})+'\n')
    return JSON.parse((await lines.next()).value)
  })
}finally{
  child.stdin.end('quit\n')
  assert.equal((await done)[0],0)
}
const browser=await launch()
try{
 for(const mode of ['webgpu','webgl2']){
  const p=await browser.newPage({viewport:{width:1280,height:820},offline:true,deviceScaleFactor:1})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(file.href+'?temporary&mode='+mode)
  await p.waitForFunction(()=>studio.ready||studio.error)
  assert.equal(await p.evaluate(()=>studio.backend),mode)
  await p.waitForTimeout(150)
  // Drive exactly the same 60 Hz timeline as the native probe. The
  // separate browser integration checks below use the real platform clock.
  await exercise(mode,(event,reduced=false)=>p.evaluate(({event,reduced})=>{
    const [type,x,y,d]=event
    if(type==='wheel')app.wheel(x,y,d)
    else if(type==='key')app.key(x,false,false)
    else if(type==='text')app.text(x)
    else if(type)app.pointer(type,x,y)
    app.tick(1000/60,reduced)
    return studio.inspect()
  },{event,reduced}))
  await p.reload()
  await p.waitForFunction(()=>studio.ready)
  const inspect=()=>p.evaluate(()=>studio.inspect())
  const idle=async()=>{await p.waitForFunction(()=>!studio.inspect().animating);await p.waitForTimeout(80)}
  await p.mouse.click(874,72)
  await idle()
  assert.equal((await inspect()).page.visible,200)
  const stable=(await inspect()).frames
  await p.waitForTimeout(150)
  assert.equal((await inspect()).frames,stable)
  await p.emulateMedia({reducedMotion:'reduce'})
  await p.waitForFunction(()=>!studio.inspect().motion)
  await p.mouse.click(874,72)
  await idle()
  assert.equal((await inspect()).page.visible,15)
  await p.emulateMedia({reducedMotion:'no-preference'})
  await p.waitForFunction(()=>studio.inspect().motion)
  const hashes=new Set()
  const cdp=await p.context().newCDPSession(p)
  // No user action may be needed to advance a running transition.
  await p.mouse.click(400,72)
  for(let i=0;i<6;i++){
    const {data}=await cdp.send('Page.captureScreenshot',{format:'png',optimizeForSpeed:true})
    hashes.add(createHash('sha256').update(data).digest('hex'))
  }
  assert.ok(hashes.size>=2,'No intermediate frame')
  await idle()
  assert.equal((await inspect()).tab,1)
  assert.deepEqual(errors,[])
  await p.close()
 }
 console.table(steps)
 await writeFile('build/motion-checks.json',JSON.stringify({steps,browser:browser.version()},null,2)+'\n')
}finally{await browser.close()}
