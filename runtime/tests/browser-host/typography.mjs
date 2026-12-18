import assert from 'node:assert/strict'

// Preserve real canvas metrics and observe both measurement paths. Pretext
// uses an offscreen context in Edge. Ordinary controls use a DOM canvas.
function traceMetrics() {
  const calls=window.fontCalls={dom:0,offscreen:0,font:''}
  const prototypes=new Set([CanvasRenderingContext2D.prototype])
  if (window.OffscreenCanvas) prototypes.add(Object.getPrototypeOf(new OffscreenCanvas(1,1).getContext('2d')))
  for (const proto of prototypes) {
    const measure=proto.measureText
    proto.measureText=function(text) {
      if (window.OffscreenCanvas && this.canvas instanceof OffscreenCanvas) {
        calls.offscreen++
        calls.font=this.font
      } else calls.dom++
      return measure.call(this,text)
    }
  }
}

export async function typography({page,start,id,press,shot,touch}) {
  await page.addInitScript(traceMetrics)
  await start()
  const offline=page.url().startsWith('file:')
  if (offline) {
    assert.equal(await page.evaluate(()=>navigator.onLine),false)
    assert.equal(await page.locator('script[src],link[rel=stylesheet]').count(),0)
  }
  const calls=()=>page.evaluate(()=>window.fontCalls)
  const remeasured=async before=>{
    await page.waitForFunction(n=>window.fontCalls.offscreen>n,before.offscreen)
    return calls()
  }
  const lines=name=>id(name).locator('[data-line]').allTextContents()
  const probe=['项目进度','75% · React','19.3.1']
  for (const name of ['probe','passage']) assert.equal(await id(name).getAttribute('data-text-engine'),'pretext',name)
  assert.equal(await id('headline').getAttribute('data-text-engine'),null)
  assert.deepEqual(await lines('probe'),probe)
  const passage=id('passage')
  const initial=await passage.boundingBox()
  const all=await passage.getAttribute('aria-label')
  const first=await calls()
  assert.ok(first.offscreen>0 && first.dom>0,'expected independent Pretext and ordinary text measurement')
  assert.match(first.font,/Segoe UI/)
  assert.ok((await lines('passage')).includes(''),'preserve the blank line between paragraphs')
  const origin=await passage.locator('[data-line="0"]').boundingBox()
  assert.ok(Math.abs(origin.x-initial.x)<.1)
  await shot('first')
  await press('width1')
  const narrow=await passage.boundingBox()
  assert.ok(narrow.width<initial.width && narrow.height>=initial.height)
  await press('align2')
  const justified=await passage.evaluate(el=>{
    const line=el.querySelector('[data-line="0"]')
    const runs=[...line.querySelectorAll('[data-run]')]
    return {width:line.getBoundingClientRect().width,positions:runs.map(run=>run.getBoundingClientRect().x)}
  })
  assert.ok(Math.abs(justified.width-narrow.width)<.1)
  assert.ok(justified.positions.length>1 && justified.positions.every((x,i,a)=>!i||x>a[i-1]))
  await shot('justify')
  await press('trim')
  assert.equal(await passage.getAttribute('data-truncated'),'true')
  assert.equal((await lines('passage')).length,2)
  assert.ok((await lines('passage'))[1].endsWith('…'))
  assert.equal(await passage.getAttribute('aria-label'),all)
  assert.equal(await page.getByRole('group',{name:all.replace(/\s+/g,' ').trim(),exact:true}).count(),1)
  assert.equal(await passage.locator('[data-line]:not([aria-hidden=true])').count(),0)
  const trimmed=await passage.boundingBox()
  assert.ok((await id('rule').boundingBox()).y>=trimmed.y+trimmed.height)
  await press('align1')
  await press('width0')
  await shot('ellipsis')
  await press('trim')
  const centered=await passage.locator('[data-line]').last().boundingBox()
  assert.ok(Math.abs(centered.x+centered.width/2-initial.x-initial.width/2)<.1)
  // Revisit previously laid out widths. Count actual calls rather than
  // assuming a particular split into words, graphemes or kerning probes.
  await press('align0')
  const warm=await calls()
  await press('width1')
  await press('align2')
  await press('align0')
  await press('width0')
  const cached=await calls()
  assert.equal(cached.offscreen,warm.offscreen,'cached Pretext metrics were measured again')
  await press('sample2')
  assert.ok((await lines('passage')).some(l=>l.includes('👨‍👩‍👧‍👦')))
  await id('edit').fill('一次输入 👩‍💻 和 café')
  assert.deepEqual(await lines('passage'),['一次输入 👩‍💻 和 café'])
  const editor=id('edit')
  assert.equal(await editor.evaluate(el=>el.tagName),'TEXTAREA')
  await editor.fill('第一段')
  await editor.press('End')
  await editor.press('Enter')
  await editor.press('Enter')
  await page.keyboard.insertText('第二段')
  assert.equal(await editor.inputValue(),'第一段\n\n第二段')
  assert.deepEqual(await lines('passage'),['第一段','','第二段'])
  await shot('multiline')
  await press('reset')
  assert.equal(await id('edit').inputValue(),'')
  const before=await calls()
  await page.evaluate(()=>document.fonts.dispatchEvent(new Event('loadingdone')))
  const reload=await remeasured(before)
  await page.evaluate(()=>{ document.body.style.fontFamily='"Courier New",monospace' })
  const fontChange=await remeasured(reload)
  assert.match(fontChange.font,/Courier New/)
  await page.evaluate(()=>{ document.body.style.removeProperty('font-family') })
  const restored=await remeasured(fontChange)
  assert.match(restored.font,/Segoe UI/)
  await page.evaluate(()=>{ document.documentElement.lang='ja-JP' })
  const language=await remeasured(restored)
  await page.evaluate(()=>{ document.documentElement.lang='zh-CN' })
  const original=await remeasured(language)
  const cdp=await page.context().newCDPSession(page)
  const dpr=await page.evaluate(()=>devicePixelRatio)
  await cdp.send('Emulation.setDeviceMetricsOverride',{
    ...page.viewportSize(),deviceScaleFactor:dpr+.25,mobile:touch
  })
  // A CDP-only density override can leave the viewport dimensions unchanged.
  await page.evaluate(()=>dispatchEvent(new Event('resize')))
  const density=await remeasured(original)
  assert.equal(await page.evaluate(()=>devicePixelRatio),dpr+.25)
  await cdp.detach()
  assert.deepEqual(await lines('probe'),probe)
  return {engine:'pretext',offline,probe,initial,narrow,trimmed,remeasuredAfterFontChange:true,
    metrics:{first,warm,cached,reload,fontChange,restored,language,density}}
}
