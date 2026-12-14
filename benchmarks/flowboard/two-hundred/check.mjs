import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'

const browser=await launch()
try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:900}})
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  await page.goto(new URL('./build/index.html',import.meta.url).href)
  const picture=name=>page.screenshot({path:fileURLToPath(new URL('./build/'+name+'.png',import.meta.url)),fullPage:true})
  await picture('compute')
  await page.click('#rerun')
  await page.waitForFunction(()=>!document.querySelector('#rerun').disabled)
  const note=await page.textContent('#run-note')
  console.log(note,await page.locator('article').allTextContents())
  assert.match(note,/本机实测/)
  await page.click('#switch')
  for(const mode of ['full','local','culled']){
    await page.selectOption('#mode',mode)
    for(const engine of ['main','worker']){
      await page.selectOption('#engine',engine)
      await page.locator('#stage[data-ready=true][data-mode='+mode+'][data-engine='+engine+']').waitFor()
      const frame=await (await page.locator('#stage iframe').elementHandle()).contentFrame()
      assert.equal(await frame.locator('#app').getAttribute('data-render'),engine)
      assert.equal(await frame.locator('[data-testid^=card-]').count(),mode==='culled'?15:200)
      const card=frame.getByTestId('card-c')
      const box=await card.boundingBox()
      const links=()=>frame.locator('[data-testid^=edge-] path').evaluateAll(els=>els.map(el=>el.getAttribute('d')))
      const before=await links()
      assert.equal(before.length,3)
      if(mode==='full'&&engine==='main')await picture('preview')
      const x=box.x+box.width/2,y=box.y+box.height/2
      await page.mouse.move(x,y)
      await page.mouse.down()
      await page.mouse.move(x+40,y-25,{steps:6})
      await page.mouse.up()
      await frame.waitForFunction(()=>!document.querySelector('[data-testid=undo]').disabled)
      const after=await card.boundingBox()
      assert.ok(Math.abs(after.x-box.x-40)<2 && Math.abs(after.y-box.y+25)<2)
      assert.ok((await links()).every((v,i)=>v!==before[i]))
      await frame.getByTestId('undo').click()
      await frame.waitForFunction(()=>document.querySelector('[data-testid=undo]').disabled)
      assert.deepEqual(await links(),before)
      assert.equal(await frame.locator('.ui-notice:visible').count(),0)
      console.log('passed',engine,mode)
    }
  }
  for(const width of [768,390,320]){
    await page.setViewportSize({width,height:840})
    await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth)
    if(width===390)await picture('phone')
  }
  await page.click('#switch')
  await page.locator('#compute:visible').waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await picture('compute-phone')
  assert.deepEqual(errors,[])
}finally{await browser.close()}
