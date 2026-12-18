// Interactive page acceptance. Inspect uploads separately from the timed run.
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {fileURLToPath} from 'node:url'
import {writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const browser=await launch()
const entry=new URL('./build/index.html',import.meta.url)
entry.searchParams.set('mode','rustgpu')
try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:900}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  page.setDefaultTimeout(10000)
  await page.addInitScript(()=>{
    const get=OffscreenCanvas.prototype.getContext
    OffscreenCanvas.prototype.getContext=function(type,...args){
      const ctx=get.call(this,type,...args)
      if(type==='webgl2'&&this.width===1140)window.device=ctx
      return ctx
    }
  })
  await page.goto(entry.href)
  const wait=async()=>{
    await page.locator('#stage[data-ready=true]').waitFor()
    return page.evaluate(()=>experiment)
  }
  const initial=await wait()
  assert.equal(initial.mode,'rustgpu')
  assert.equal(initial.last.backend,'Rust WebGL2')
  const table=await page.locator('tr[aria-current=true] td').allTextContents()
  assert.ok(table.length===4&&table.every(t=>Number(t)>0))
  const proof={inputs:initial.inputs,scenarios:[]}
  const {mouse}=page
  for(const all of [true,false]){
    await page.setChecked('#overview',all)
    for(const incremental of [true,false]){
      await page.setChecked('#incremental',incremental)
      await page.check('#outline')
      const init=await wait()
      assert.equal(init.width,all?4160:1140)
      assert.equal(init.incremental,incremental)
      const rect=await page.locator('#stage canvas').boundingBox()
      const x=rect.x+rect.width*(init.ox+init.scale*init.last.x)/1140
      const y=rect.y+rect.height*(init.oy+init.scale*init.last.y)/740
      await mouse.move(x,y)
      await mouse.down()
      await mouse.move(x+32,y-10,{steps:4})
      const {paint,changed,backend}=await page.evaluate(()=>experiment.last)
      assert.equal(changed,3)
      assert.equal(backend,'Rust WebGL2')
      assert.equal(paint.draws,1)
      assert.equal(paint.uploadedBytes,paint.instances*64)
      assert.equal(await page.isVisible('#damage'),incremental)
      assert.equal(paint.painted<paint.total,incremental)
      assert.equal(await page.textContent('#draws'),'1')
      assert.equal(await page.textContent('#painted'),paint.painted+' / '+paint.total)
      const area=await page.textContent('#area')
      assert.equal(parseFloat(area)<100,incremental)
      if(incremental)await page.screenshot({path:all?'build/gpu-all.png':'build/gpu-near.png',fullPage:true})
      proof.scenarios.push({all,incremental,area,...paint})
      await mouse.up()
      assert.equal(await page.isVisible('#damage'),false)
    }
  }
  // A lost GPU context must be reported and retry must allocate a new canvas.
  await page.evaluate(()=>device.getExtension('WEBGL_lose_context').loseContext())
  await page.locator('#retry:visible').waitFor()
  assert.match(await page.textContent('#status'),/WebGL2/)
  await page.click('#retry')
  assert.equal((await wait()).last.backend,'Rust WebGL2')
  await page.click('[data-mode=cpui]')
  assert.equal((await wait()).last.backend,'CPUI')
  await page.click('[data-mode=rustgpu]')
  assert.equal((await wait()).last.backend,'Rust WebGL2')
  assert.deepEqual(errors,[])
  proof.recovery=true
  await writeFile('build/controls.json',JSON.stringify(proof,null,2)+'\n')
  console.log(proof.scenarios,'recovery passed')
}finally{await browser.close()}
