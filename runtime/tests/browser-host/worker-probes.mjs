import assert from 'node:assert/strict'

// Detaching a CDP input session in Chromium resets navigator.onLine on a
// mobile page. Keep that session alive until all offline assertions finish.
const sessions=new WeakMap()
async function inputSession(page) {
  const cdp=await page.context().newCDPSession(page)
  sessions.set(page,cdp)
  return cdp
}
export async function releaseInput(page) {
  const cdp=sessions.get(page)
  if(cdp)await cdp.detach()
}

// This init script only observes the window. Playwright does not install it
// inside workers. Preserve calls and transfer lists, never consume the bitmap.
export function probe({fallback, audio}) {
  const trace=window.__workerProbe={
    wasm:[], sent:0, received:0, frames:0, bitmaps:0, ack:0, patches:0, input:[], tones:[], undo:[],
  }
  for(const type of ['pointerdown','pointerup','pointercancel','click']) {
    document.addEventListener(type,event=>{
      const undo=event.target.closest?.('[data-testid=undo]')
      if(undo)trace.undo.push({type,disabled:undo.disabled,pointer:event.pointerType})
    },true)
  }
  for(const name of ['compile','compileStreaming','instantiate','instantiateStreaming','Module','Instance']) {
    const fn=WebAssembly[name]
    if (fn) WebAssembly[name]=new Proxy(fn,{
      apply(f,self,args){ trace.wasm.push(name); return Reflect.apply(f,self,args) },
      construct(f,args,ctor){ trace.wasm.push(name); return Reflect.construct(f,args,ctor) }
    })
  }
  if(fallback) {
    Object.defineProperty(window,'Worker',{configurable:true,value:undefined})
  } else {
    const seen=new WeakSet()
    const post=Worker.prototype.postMessage
    Worker.prototype.postMessage=function(...args) {
      if(!seen.has(this)) {
        seen.add(this)
        this.addEventListener('message',({data})=>{
          trace.received++
          if(data?.type==='frame')trace.frames++
          if(data?.type==='bitmap'&&data.image?.bitmap instanceof ImageBitmap)trace.bitmaps++
          if(data?.type==='patch')trace.patches++
        })
      }
      trace.sent++
      const message=args[0]
      if(message?.type==='ack'&&!message.error)trace.ack++
      if(message?.type==='event'&&message.event?.kind==='input')trace.input.push(message.event.value)
      return Reflect.apply(post,this,args)
    }
  }
  if(audio) {
    const start=OscillatorNode.prototype.start
    OscillatorNode.prototype.start=function(...args) {
      trace.tones.push(args[0]-this.context.currentTime)
      return Reflect.apply(start,this,args)
    }
  }
}

export async function inspect(page,{app,offline,fallback}) {
  const trace=await page.evaluate(()=>({...window.__workerProbe,
    canvasKit:typeof window.CanvasKitInit==='function', online:navigator.onLine, runtime:!!window.Nuo?.React,
    failure:!document.querySelector('#failure')?.hidden,
    mode:document.querySelector('#app')?.dataset.render
  }))
  assert.equal(trace.failure,false,app+' startup failure')
  assert.equal(trace.mode,fallback?'main':'worker')
  if (offline) assert.equal(trace.online,false)
  const workers=await Promise.all(page.workers().map(worker=>worker.evaluate(()=>({
    name:self.name,dedicated:self instanceof DedicatedWorkerGlobalScope,runtime:!!self.Nuo?.React,
    canvasKit:typeof self.CanvasKitInit==='function',
    scheme:location.protocol, entry:location.protocol==='blob:'?'blob':location.pathname
  }))))
  if(fallback) {
    assert.equal(workers.length,0)
    assert.ok(trace.runtime)
    assert.ok(trace.wasm.length>0,'main-thread instrumentation did not see fallback Wasm')
  } else {
    const ui=workers.filter(w=>w.name==='nuo-ui')
    assert.equal(ui.length,1,'expected a live nuo-ui worker')
    assert.ok(ui[0].dedicated && ui[0].runtime,'React did not load in the dedicated worker')
    assert.equal(trace.runtime,false,'React runtime installed on the main thread')
    assert.equal(ui[0].entry,offline?'blob':'/host.js')
    assert.deepEqual(trace.wasm,[],'Wasm compiled/instantiated on the window')
    assert.equal(trace.canvasKit,false,'main thread initialized CanvasKit')
    assert.ok(trace.sent>0 && trace.received>0 && trace.frames>0,'worker did not send a UI frame')
    const draws=['whiteboard','pomodoro'].includes(app)
    assert.equal(ui[0].canvasKit,draws,'unexpected worker CanvasKit loading policy')
    if(draws) {
      assert.ok(trace.bitmaps>0,'no worker-rendered image')
      assert.equal(trace.ack,trace.bitmaps,'missing successful bitmap ACK')
    }
  }
  return {...trace,workers}
}

export async function center(locator) {
  const box=await locator.boundingBox()
  assert.ok(box,'missing element bounds')
  return [box.x+box.width/2,box.y+box.height/2]
}

// Sample the composited page. The displayed element can be an OffscreenCanvas
// placeholder or a bitmaprenderer that cannot be read with getContext('2d').
export async function colors(canvas) {
  const bytes=await canvas.screenshot({scale:'css'})
  return canvas.page().evaluate(async encoded=>{
    const png=new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],{type:'image/png'})
    const bitmap=await createImageBitmap(png)
    const scratch=document.createElement('canvas')
    scratch.width=bitmap.width
    scratch.height=bitmap.height
    const ctx=scratch.getContext('2d',{willReadFrequently:true})
    ctx.drawImage(bitmap,0,0)
    bitmap.close()
    return [15,65].map(x=>[...ctx.getImageData(
      Math.floor(x*scratch.width/80),Math.floor(15*scratch.height/40),1,1
    ).data])
  },bytes.toString('base64'))
}

export async function gesture(page,touch) {
  if(!touch) return {
    async down([x,y]){ await page.mouse.move(x,y);await page.mouse.down() },
    move:([x,y])=>page.mouse.move(x,y,{steps:6}),
    up:()=>page.mouse.up(),
    async cancel(){await page.keyboard.press('Escape');await page.mouse.up()},
  }
  const cdp=await inputSession(page)
  function touchEvent(type,point) {
    return cdp.send('Input.dispatchTouchEvent',{
      type,touchPoints:point?[{x:point[0],y:point[1],id:33}]:[]
    })
  }
  return {
    down:p=>touchEvent('touchStart',p),move:p=>touchEvent('touchMove',p),
    // Keep touch drags and taps on the same CDP input stream. Let the
    // button present its pressed state before lifting the finger.
    async tap(p) {
      await touchEvent('touchStart',p)
      await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
      await touchEvent('touchEnd')
    },
    up:()=>touchEvent('touchEnd'),cancel:()=>touchEvent('touchCancel')
  }
}

export async function controlledInput(page,field,passage) {
  const latest='第十二次编辑 👩‍💻'
  const committed='会议草图 · 终稿'
  await field.focus()
  // Submit all local edits in one JS turn, then record any programmatic
  // rewrites while older frames are still in flight.
  await field.evaluate((el,last)=>{
    for(let i=1;i<=12;i++) {
      el.value=i===12?last:'编辑 '+i
      el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:el.value}))
    }
    el.setSelectionRange(1,3)
    const desc=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')
    window.__edits={el,rewrites:[]}
    Object.defineProperty(el,'value',{
      configurable:true,get:desc.get,
      set(next) {
        if(this.value!==next)window.__edits.rewrites.push(next)
        desc.set.call(this,next)
      }
    })
  },latest)
  const waitLabel=label=>page.waitForFunction(value=>
    document.querySelector('[data-testid=passage]')?.getAttribute('aria-label')===value,label)
  await waitLabel(latest)
  const echo=await field.evaluate(el=>{
    const captured=window.__edits
    delete el.value
    return {same:captured.el===el,value:el.value,start:el.selectionStart,end:el.selectionEnd,rewrites:captured.rewrites}
  })
  assert.deepEqual(echo,{same:true,value:latest,start:1,end:3,rewrites:[]})
  const cdp=await inputSession(page)
  {
    await field.selectText()
    await cdp.send('Input.imeSetComposition',{text:'huiyi',selectionStart:5,selectionEnd:5})
    assert.equal(await field.inputValue(),'huiyi')
    const width=(await passage.boundingBox()).width
    const size=page.viewportSize()
    await page.setViewportSize({width:size.width-(size.width>800?130:36),height:size.height})
    await page.waitForFunction(w=>document.querySelector('[data-testid=passage]')?.getBoundingClientRect().width<w-2,width)
    assert.equal(await field.inputValue(),'huiyi','resize replaced the active composition')
    assert.equal(await passage.getAttribute('aria-label'),latest,'uncommitted preedit reached React')
    assert.ok(await field.evaluate(el=>el===window.__edits.el && el===document.activeElement))
    await cdp.send('Input.insertText',{text:committed})
    await waitLabel(committed)
    assert.equal(await field.inputValue(),committed)
    const sent=await page.evaluate(()=>window.__workerProbe.input)
    assert.ok(sent.includes(latest) && !sent.includes('huiyi'))
    assert.equal(sent.filter(s=>s===committed).length,1)
    return {localEdits:12,staleRewrites:echo.rewrites.length,compositionPreserved:true,committed}
  }
}
