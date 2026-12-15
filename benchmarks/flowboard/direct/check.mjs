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
  async function pixels(name){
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
    if(name)await writeFile('build/'+name+'.png',shot)
    return page.evaluate(async data=>{
      const img=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'}))
      const {width,height}=img
      if(width!==1140||height!==740)throw Error('Canvas is not displayed at native resolution: '+width+'x'+height)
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
  const mouse=page.mouse
  for(const all of [false,true]){
    if(all)await page.check('#overview')
    const initial=await wait()
    const board=await canvas.boundingBox()
    const cx=board.x+board.width*(initial.ox+initial.scale*initial.last.x)/1140
    const cy=board.y+board.height*(initial.oy+initial.scale*initial.last.y)/740
    await mouse.move(cx,cy)
    await mouse.down()
    await wait()
    await mouse.move(cx+(all?22:42),cy-(all?7:17),{steps:6})
    const {last}=await wait()
    assert.ok(await page.isVisible('#damage'))
    assert.ok(parseFloat(await page.textContent('#area'))<100)
    assert.equal(await page.textContent('#nodes'),last.paint.painted+' / '+last.paint.total)
    await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
    await page.screenshot({path:all?'build/all.png':'build/preview.png',fullPage:true})
    await page.keyboard.press('Escape')
    await mouse.up()
    await wait()
    assert.ok(!await page.isVisible('#damage'))
  }
  await page.click('#compare')
  assert.ok(await page.locator('#fiber').isVisible())
  assert.ok(+(await page.textContent('#worker-split'))>0)
  await page.keyboard.press('Escape')
  // Use integer CSS coordinates and a 1:1 pixel ratio. Exclude only the
  // optional DOM outline; the image under test is the composited canvas.
  await page.setViewportSize({width:1600,height:960})
  for(const cpu of [true,false]){
    await page.goto(entry+'?plain&full'+(cpu?'&cpu':''))
    await wait()
    await page.addStyleTag({content:`
      main{align-items:start;grid-template-columns:1140px 370px}
      .board{margin:0;max-width:none}
      #stage{position:absolute;left:10px;top:145px;width:1140px;height:740px;border-radius:0;box-shadow:none}
      .info{display:none}
    `})
    for(const all of [false,true]){
      if(all)await page.check('#overview')
      await wait()
      let reference
      for(const mode of cpu?['direct']:['main','commands','bitmap','direct']){
        await page.click('[data-mode='+mode+']')
        await wait()
        for(const incremental of [false,true]){
          await page.setChecked('#incremental',incremental)
          const shots=await exercise(mode,all,incremental,cpu)
          reference??=shots
          console.log(cpu?'CPU':'WebGL2',all,mode,incremental,Object.values(shots).map(x=>x.slice(0,8)).join(' '))
          assert.deepEqual(shots,reference)
          proof.push({mode,all,incremental,cpu,shots})
        }
      }
    }
  }
  async function exercise(mode,all,incremental,cpu){
    const init=await wait()
    assert.equal(init.last.cards,200)
    assert.equal(init.mode,mode)
    assert.equal(init.incremental,incremental)
    assert.equal(init.last.backend,cpu?'CPU':'WebGL2')
    const {scale,ox,oy}=init
    const r=await canvas.boundingBox()
    const at=(x,y)=>[r.x+r.width*(ox+scale*x)/1140,r.y+r.height*(oy+scale*y)/740]
    const {x,y}=init.last
    const first=await pixels()
    await mouse.move(...at(x,y))
    await mouse.down()
    const down=await wait()
    const capture=async (name,dx,dy,connections=3)=>{
      await mouse.move(...at(x+dx,y+dy))
      const step=await wait()
      assert.equal(!!step.last.paint.dirty,incremental)
      assert.ok(step.last.patch)
      assert.equal(step.last.changed,connections)
      assert.ok(!await page.isVisible('#damage'))
      return pixels([cpu?'cpu':'webgl',all?'all':'near',mode,incremental?'local':'full',name].join('-'))
    }
    const short=await capture('short',24.5,9.75)
    const overlap=await capture('overlap',all?260:360,224)
    const reverse=await capture('reverse',all?-368:-320,-185)
    await mouse.move(...at(x+130,y+18),{steps:5})
    const t=await wait()
    assert.equal(t.last.changed,3)
    assert.equal(t.last.patch,true)
    assert.equal(!!t.last.paint.dirty,incremental)
    assert.equal(t.last.layouts,down.last.layouts)
    assert.ok(Math.abs(t.last.x-x-130)<.01 && Math.abs(t.last.y-y-18)<.01)
    const dragged=await pixels()
    await mouse.up()
    await wait()
    const released=await pixels()
    assert.equal(new Set([first,dragged,released]).size,3)
    await mouse.click(...at(init.width-177,37))
    await wait()
    assert.equal(await pixels(),first,'undo pixels')
    await mouse.move(...at(x,y-112))
    await mouse.down()
    await wait()
    const isolated=await capture('isolated',33,-97,0)
    const corner=await capture('corner',init.width-x-20,init.height-y-12,0)
    await page.keyboard.press('Escape')
    await mouse.up()
    await wait()
    assert.equal(await pixels(),first,'cancel pixels')
    if(!all){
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
    return {first,short,overlap,reverse,dragged,released,isolated,corner}
  }
  await page.goto(entry)
  await wait()
  for(const width of [768,390,320]){
    await page.setViewportSize({width,height:840})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(width===390)await page.screenshot({path:'build/mobile.png',fullPage:true})
  }
  assert.deepEqual(errors,[])
  const renderer=await page.evaluate(()=>{
    const gl=new OffscreenCanvas(1,1).getContext('webgl2')
    const ext=gl?.getExtension('WEBGL_debug_renderer_info')
    return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown'
  })
  console.log('WebGL probe',renderer)
  await writeFile('build/checks.json',JSON.stringify({renderer,proof},null,2))
}finally{await b.close()}
