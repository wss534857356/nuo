import assert from 'node:assert/strict'

export async function typography({page,start,id,press,shot}) {
  await page.addInitScript(()=>{
    const measure=CanvasRenderingContext2D.prototype.measureText
    window.northCalls=0
    CanvasRenderingContext2D.prototype.measureText=function(text){
      if(text==='North')window.northCalls++
      return measure.call(this,text)
    }
  })
  await start()
  const lines=name=>id(name).locator('[data-line]').allTextContents()
  const probe=['项目进度','75% · React','19.3.1']
  assert.deepEqual(await lines('probe'),probe)
  const initial=await id('passage').boundingBox()
  const all=await id('passage').getAttribute('aria-label')
  assert.equal(await page.evaluate(()=>window.northCalls),1)
  await shot('first')
  await press('width1')
  const narrow=await id('passage').boundingBox()
  assert.ok(narrow.width<initial.width && narrow.height>=initial.height)
  await press('align2')
  assert.ok(await id('passage').locator('[data-run]').count()>1)
  await shot('justify')
  await press('trim')
  assert.equal(await id('passage').getAttribute('data-truncated'),'true')
  assert.equal((await lines('passage')).length,2)
  assert.ok((await lines('passage'))[1].endsWith('…'))
  assert.equal(await id('passage').getAttribute('aria-label'),all)
  const trimmed=await id('passage').boundingBox()
  assert.ok((await id('rule').boundingBox()).y>=trimmed.y+trimmed.height)
  await press('align1')
  await press('width0')
  assert.equal(await page.evaluate(()=>window.northCalls),1,'resizing or realigning measured the same word twice')
  await shot('ellipsis')
  await press('trim')
  await press('sample2')
  assert.ok((await lines('passage')).some(l=>l.includes('👨‍👩‍👧‍👦')))
  await id('edit').fill('一次输入 👩‍💻 和 café')
  assert.deepEqual(await lines('passage'),['一次输入 👩‍💻 和 café'])
  await press('reset')
  assert.equal(await id('edit').inputValue(),'')
  assert.equal(await page.evaluate(()=>window.northCalls),1)
  await page.evaluate(()=>document.fonts.dispatchEvent(new Event('loadingdone')))
  await page.waitForFunction(()=>window.northCalls===2)
  assert.deepEqual(await lines('probe'),probe)
  return {probe,initial,narrow,trimmed,remeasuredAfterFontChange:true}
}
