// Pixel tests use the same logical gestures as check-windows.mjs. The page
// has its own font rasterizer, so compare bytes within a backend, not across OSes.
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {fileURLToPath} from 'node:url'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {PNG}=createRequire(import.meta.url)('../../../runtime/node_modules/playwright-core/lib/utilsBundle.js')
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
await mkdir('build/webgpu',{recursive:true})
const entry=new URL('./build/index.html',import.meta.url)
const sha=b=>createHash('sha256').update(b).digest('hex')
const browser=await launch()
const report={browser:browser.version(),runs:[],comparisons:[]}
try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:900}})
  const errors=[]
  page.setDefaultTimeout(20000)
  page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  await page.addInitScript(()=>{
    if(!navigator.gpu)return
    const log=window.gpuLog={submits:0,passes:0,blits:0,uploads:0,errors:[]}
    function wrap(proto,key,record){
      const fn=proto[key]
      proto[key]=function(...args){record(...args);return fn.apply(this,args)}
    }
    wrap(GPUCanvasContext.prototype,'configure',({device,format})=>{
      log.format=format
      const info=device.adapterInfo
      log.adapter=info&&{vendor:info.vendor,architecture:info.architecture,fallback:info.isFallbackAdapter}
      device.addEventListener('uncapturederror',e=>log.errors.push(e.error.message))
    })
    wrap(GPUQueue.prototype,'submit',()=>log.submits++)
    wrap(GPUQueue.prototype,'writeTexture',()=>log.uploads++)
    wrap(GPURenderPassEncoder.prototype,'draw',(count)=>{if(count===4)log.passes++;if(count===3)log.blits++})
  })
  const wait=async()=>{
    await page.waitForFunction(()=>window.experiment?.error||window.experiment?.last?.seq===window.experiment?.sent&&window.experiment?.last)
    const state=await page.evaluate(()=>experiment)
    assert.equal(state.error,undefined)
    return state
  }
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const canvas=page.locator('#stage canvas'),mouse=page.mouse
  for(const all of [false,true]){
    let reference
    for(const full of [true,false]){
      const name=(all?'all':'near')+(full?'-full':'-dirty')
      await page.goto(entry.href+'?mode=wgpu'+(all?'':'&viewport')+(full?'&full':''))
      await page.addStyleTag({content:'#stage{position:fixed;inset:0 auto auto 0;z-index:10;width:1140px;height:740px;border-radius:0}'})
      const start=await wait()
      assert.equal(start.last.backend,'BrowserWebGpu')
      assert.equal(start.last.cards,200)
      assert.equal(start.last.edges,3)
      assert.equal(start.incremental,!full)
      assert.equal(start.width,all?4160:1140)
      const {x,y}=start.last
      const point=(x,y)=>[start.ox+x*start.scale,start.oy+y*start.scale]
      const hashes={},stats={}
      const capture=async step=>{
        const state=await wait()
        stats[step]=state.last
        await settle()
        let shot=await canvas.screenshot()
        for(let i=0;i<5;i++){
          const next=await canvas.screenshot()
          if(next.equals(shot))break
          assert.ok(i<4,'Unstable canvas')
          shot=next
        }
        const image=PNG.sync.read(shot)
        assert.equal(image.width,1140)
        assert.equal(image.height,740)
        const [cx,cy]=point(state.last.x,state.last.y)
        let hits=0,total=0
        const data=image.data
        for(let a=Math.ceil(cx-85*start.scale);a<cx+85*start.scale;a++)
          for(let b=Math.ceil(cy-34*start.scale);b<cy+34*start.scale;b++){
            const i=(1140*b+a)*4
            if(Math.abs(data[i]-22)<6&&Math.abs(data[i+1]-78)<6&&Math.abs(data[i+2]-69)<6)hits++
            total++
          }
        assert.ok(hits/total>.43,'Missing card at '+step)
        hashes[step]=sha(data)
        await writeFile('build/webgpu/'+name+'-'+step+'.png',shot)
      }
      await capture('first')
      await mouse.move(...point(x,y))
      await mouse.down()
      await capture('pressed')
      const uploads=await page.evaluate(()=>gpuLog.uploads)
      for(const [step,dx,dy] of [['reverse',-100,-45],['dragged',145,30]]){
        await mouse.move(...point(x+dx,y+dy))
        await capture(step)
        const s=stats[step]
        assert.equal(s.layouts,stats.pressed.layouts)
        assert.equal(s.changed,3)
        assert.equal(!!s.paint.dirty,!full)
        assert.equal(s.paint.painted<s.paint.total,!full)
        assert.ok(Math.abs(s.x-x-dx)<.05&&Math.abs(s.y-y-dy)<.05)
        assert.equal(await page.evaluate(()=>gpuLog.uploads),uploads)
      }
      await mouse.up()
      await capture('released')
      const undo=()=>mouse.click(...point(start.width-177,37))
      await undo()
      await capture('undo')
      await mouse.move(...point(x,y))
      await mouse.down()
      await mouse.move(...point(x+38,y+25))
      await page.keyboard.press('Escape')
      await mouse.up()
      await capture('cancel')
      assert.equal(hashes.first,hashes.cancel)
      assert.equal(hashes.first,hashes.undo)
      assert.equal(new Set(Object.values(hashes)).size,5)
      if(!all){
        await mouse.move(...point(x+112,y))
        await mouse.down()
        await mouse.move(...point(x+360,y+224))
        await mouse.up()
        await capture('link')
        assert.equal(stats.link.edges,4)
        assert.notEqual(hashes.first,hashes.link)
        await undo()
        await capture('unlinked')
        assert.equal(hashes.first,hashes.unlinked)
      }
      const gpu=await page.evaluate(()=>gpuLog)
      assert.deepEqual(gpu.errors,[])
      assert.ok(gpu.submits>0&&gpu.submits===gpu.blits&&gpu.passes===gpu.blits)
      if(full)reference=hashes
      else assert.deepEqual(hashes,reference)
      report.runs.push({name,inputs:start.inputs,gpu,hashes,stats})
      console.log(name,gpu.adapter,gpu.passes,'batches')
    }
  }
  report.comparisons=report.runs.filter(r=>r.name.endsWith('dirty')).flatMap(r=>Object.keys(r.hashes))
  assert.equal(report.comparisons.length,16)
  await page.goto(entry.href+'?viewport&outline')
  const first=await wait()
  const r=await canvas.boundingBox()
  await mouse.move(r.x+r.width/2,r.y+r.height*first.last.y/740)
  await mouse.down()
  await mouse.move(r.x+r.width*.56,r.y+r.height*.46,{steps:5})
  await settle()
  assert.ok(await page.locator('#damage').isVisible())
  assert.equal(await page.textContent('#web-backend'),'WebGPU')
  assert.equal(await page.textContent('#draws'),'2')
  await page.screenshot({path:'build/webgpu/preview.png',fullPage:true})
  await mouse.up()
  for(const mode of ['rustgpu','cpui','skcpu','skgpu','wgpu']){
    await page.click('[data-mode='+mode+']')
    assert.equal((await wait()).mode,mode)
    assert.equal(await page.isVisible('#portable'),mode==='wgpu')
  }
  for(const width of [1100,960,768,390,320]){
    await page.setViewportSize({width,height:840})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width)
  }
  assert.deepEqual(errors,[])
  await writeFile('build/webgpu/checks.json',JSON.stringify(report,null,2)+'\n')
}finally{await browser.close()}
