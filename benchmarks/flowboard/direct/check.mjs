import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {fileURLToPath} from 'node:url'
import {writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const b=await launch()
const proof=[]
try{
  const page=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1,offline:true})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  page.setDefaultTimeout(12000)
  const entry=new URL('./build/index.html',import.meta.url).href
  const canvas=page.locator('canvas')
  const wait=async()=>{
    await page.waitForFunction(()=>experiment.error||experiment.last?.seq===experiment.sent)
    const t=await page.evaluate(()=>experiment)
    assert.equal(t.error,undefined)
    return t
  }
  async function pixels(){
    // A submission receipt may precede composition. Compare stable images,
    // not an arbitrary animation tick immediately after the receipt.
    await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
    let shot=await canvas.screenshot()
    for(let attempt=0;attempt<5;attempt++){
      const next=await canvas.screenshot()
      if(next.equals(shot))break
      assert.ok(attempt<4,'canvas did not settle')
      shot=next
    }
    return page.evaluate(async data=>{
      const img=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'}))
      const {width,height}=img
      const ctx=new OffscreenCanvas(width,height).getContext('2d')
      ctx.drawImage(img,0,0)
      img.close()
      const rgba=ctx.getImageData(0,0,width,height).data
      let dark=0
      for(let i=0;i<rgba.length;i+=4)if(rgba[i]<42&&rgba[i+1]>60&&rgba[i+1]<100&&rgba[i+2]<100)dark++
      if(dark<200)throw Error('Empty card surface')
      const digest=await crypto.subtle.digest('SHA-256',rgba)
      return [...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('')
    },shot.toString('base64'))
  }
  await page.goto(entry)
  await wait()
  await page.screenshot({path:'build/preview.png',fullPage:true})
  await page.click('#compare')
  assert.ok(await page.locator('#fiber').isVisible())
  assert.ok(+(await page.textContent('#worker-split'))>0)
  await page.keyboard.press('Escape')
  const mouse=page.mouse
  for(const all of [false,true]){
    if(all)await page.check('#overview')
    let reference
    for(const mode of ['main','commands','bitmap','direct']){
      await page.click('[data-mode='+mode+']')
      const init=await wait()
      assert.equal(init.last.cards,200)
      assert.equal(init.mode,mode)
      const {scale,ox,oy}=init
      const r=await canvas.boundingBox()
      const at=(x,y)=>[r.x+r.width*(ox+scale*x)/1140,r.y+r.height*(oy+scale*y)/740]
      const {x,y}=init.last
      const first=await pixels()
      if(all&&mode==='direct')await page.screenshot({path:'build/all.png',fullPage:true})
      await mouse.move(...at(x,y))
      await mouse.down()
      await wait()
      await mouse.move(...at(x+130,y+18),{steps:5})
      const t=await wait()
      assert.equal(t.last.changed,3)
      assert.equal(t.last.patch,true)
      assert.ok(Math.abs(t.last.x-x-130)<.01 && Math.abs(t.last.y-y-18)<.01)
      const dragged=await pixels()
      await mouse.up()
      await wait()
      const released=await pixels()
      assert.equal(new Set([first,dragged,released]).size,3)
      await mouse.click(...at(init.width-177,37))
      await wait()
      assert.equal(await pixels(),first,'undo pixels')
      if(!all){
        await mouse.move(...at(x,y))
        await mouse.down()
        await mouse.move(...at(x+39,y+7))
        await wait()
        await page.keyboard.press('Escape')
        await mouse.up()
        await wait()
        assert.equal(await pixels(),first,'cancel pixels')
        await mouse.move(...at(x+112,y))
        await mouse.down()
        await mouse.move(...at(930,600))
        await mouse.up()
        const link=await wait()
        assert.equal(link.last.edges,4)
        await mouse.click(...at(init.width-177,37))
        await wait()
        assert.equal(await pixels(),first,'connect then undo')
      }
      const shots={first,dragged,released}
      reference??=shots
      console.log(all,mode,Object.values(shots).map(x=>x.slice(0,8)))
      assert.deepEqual(shots,reference)
      proof.push({mode,all,shots})
    }
  }
  for(const width of [768,390,320]){
    await page.setViewportSize({width,height:840})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(width===390)await page.screenshot({path:'build/mobile.png',fullPage:true})
  }
  await page.goto(entry+'?cpu')
  const cpu=await wait()
  assert.equal(cpu.last.backend,'CPU')
  await pixels()
  assert.deepEqual(errors,[])
  const renderer=await page.evaluate(()=>{
    const gl=new OffscreenCanvas(1,1).getContext('webgl2')
    const ext=gl?.getExtension('WEBGL_debug_renderer_info')
    return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown'
  })
  console.log('WebGL probe',renderer)
  await writeFile('build/checks.json',JSON.stringify({renderer,proof},null,2))
}finally{await b.close()}
