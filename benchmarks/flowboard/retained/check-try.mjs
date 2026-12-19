import assert from 'node:assert/strict'
import { launch } from '../../../runtime/tests/browser-host/edge.mjs'
import { countWasm } from './harness.mjs'

const browser=await launch()
try {
  const page=await browser.newPage({viewport:{width:1280,height:880},offline:true})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(14000)
  await page.addInitScript(countWasm)
  await page.goto(new URL('../../../example/legacy-board/try.html',import.meta.url).href)
  for(const engine of ['retained','paper','rnw']){
    await page.selectOption('#engine',engine)
    for(const [mode,n] of [['clipped',15],['five',5],['full',1000]]) {
      await page.selectOption('#size',mode)
      await page.waitForFunction(n=>document.querySelector('#status').textContent.startsWith('已挂载 '+n+' 张'),n)
      const board=page.frameLocator('iframe')
      const card=board.getByTestId('card-c')
      const edge=board.getByTestId('edge-a-c').locator('path')
      const original=await card.boundingBox(), d=await edge.getAttribute('d')
      const counters=()=>card.evaluate(()=>window.callCounts)
      const x=original.x+original.width/2,y=original.y+original.height/2
      await page.mouse.move(x,y)
      await page.mouse.down()
      const before=await counters()
      await page.mouse.move(x+26,y-15,{steps:3})
      const after=await counters()
      const delta=name=>after[name]-before[name]
      assert.ok(Math.abs((await card.boundingBox()).x-original.x-26)<1)
      assert.notEqual(await edge.getAttribute('d'),d)
      assert.equal(delta('inputs'),3)
      assert.equal(delta('pdg_move'),engine==='retained'?3:0)
      assert.equal(delta('pui_layout'),engine==='paper'?3:0)
      await page.mouse.up()
      await board.getByTestId('undo').click()
      assert.deepEqual(await card.boundingBox(), original)
      assert.equal(await edge.getAttribute('d'),d)
      console.log(engine,mode,n,'cards, layouts',delta('pui_layout'),'pdg_move',delta('pdg_move'))
    }
  }
  await page.click('#open')
  await page.frameLocator('iframe').locator('h1').first().waitFor()
  await page.click('#open')
  await page.frameLocator('iframe').getByTestId('card-c').waitFor()
  assert.deepEqual(errors,[])
} finally { await browser.close() }
