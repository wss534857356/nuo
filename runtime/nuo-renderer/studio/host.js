// Browser host only. The app, drawing, hit-testing, selection and undo live in Rust.
const WIDTH=1140, HEIGHT=740
const query=new URLSearchParams(location.search)
const input=document.querySelector('textarea'),notice=document.getElementById('notice')
let canvas=document.querySelector('canvas'),app,composing=false,timer,frame
const unpack=data=>Uint8Array.fromBase64?Uint8Array.fromBase64(data):Uint8Array.from(atob(data),c=>c.charCodeAt(0))
const decode=key=>unpack(payload[key])
// Both Wasm backends share one copy of the bundled clips.
const clips=payload.clips
window.nuoClip=id=>unpack(clips[id])
const ready=window.studio={ready:false,inspect:()=>JSON.parse(app.inspect())}
function fail(e){
  ready.error=String(e.message??e)
  notice.textContent='无法运行画布 · '+ready.error
  notice.hidden=false
}
const storageKey='nuo.studio.1'
function save(){
  if(!app||query.has('temporary'))return
  try{localStorage.setItem(storageKey,app.save())}
  catch(e){ready.storageError=String(e);console.warn(e)}
}
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
let last=0
function paint(){
  frame=0
  const now=performance.now()
  app.tick(last?Math.max(1,now-last):16.67,reduced.matches)
  last=app.dirty()?now:0
  if(last)frame=requestAnimationFrame(paint)
  canvas.style.cursor=app.hover()?'pointer':'default'
  const caret=app.caret()
  if(caret.length){
    input.style.left=(100*caret[0]/WIDTH)+'%'
    input.style.top=(100*caret[1]/HEIGHT)+'%'
    if(document.activeElement!==input&&document.hasFocus())input.focus({preventScroll:true})
  }else if(document.activeElement===input){
    input.blur()
    canvas.focus({preventScroll:true})
  }
  document.title='Nuo Studio · '+['白板','文档','动态','短片'][app.tab()]
}
function refresh(persist=false){
  if(app.dirty()&&!frame)frame=requestAnimationFrame(paint)
  if(persist){clearTimeout(timer);timer=setTimeout(save,400)}
}
function point(e){
  const b=canvas.getBoundingClientRect()
  return [(e.clientX-b.left)*WIDTH/b.width,(e.clientY-b.top)*HEIGHT/b.height]
}
// Layout, hit-testing and IME stay on the logical 1140 x 740 grid. The
// drawing buffer follows the canvas's actual device-pixel content box.
function pixelSize(element){
  const rect=element.getBoundingClientRect(),dpr=window.devicePixelRatio||1
  // Round the edges independently. In embedded views and emulation the
  // observer's devicePixelContentBoxSize can reflect the outer display.
  const w=Math.round(rect.right*dpr)-Math.round(rect.left*dpr)
  const h=Math.round(rect.bottom*dpr)-Math.round(rect.top*dpr)
  // Bound the retained target at 3x. Don't allocate a full monitor-sized
  // render target for each intermediate level of extreme browser zoom.
  return [Math.max(1,Math.min(WIDTH*3,w)),Math.max(1,Math.min(HEIGHT*3,h))]
}
function trackResolution(target){
  let pending=0,media
  function request(){
    cancelAnimationFrame(pending)
    pending=requestAnimationFrame(()=>{
      const [w,h]=pixelSize(canvas)
      if(w<=1||h<=1||(w===target.width&&h===target.height))return
      target.width=w
      target.height=h
      app.resize(w,h)
      // Changing the backing store clears it; repaint inside this same frame.
      cancelAnimationFrame(frame)
      paint()
    })
  }
  new ResizeObserver(request).observe(canvas)
  function density(){
    media=matchMedia('(resolution: '+window.devicePixelRatio+'dppx)')
    media.addEventListener('change',()=>{density();request()},{once:true})
  }
  density()
  window.addEventListener('resize',()=>request())
}
function connect(){
  reduced.addEventListener('change',()=>{if(!frame)frame=requestAnimationFrame(paint)})
  let pointer=null
  canvas.onpointerdown=e=>{
    if(pointer!==null||e.button!==0)return
    e.preventDefault()
    pointer=e.pointerId
    canvas.setPointerCapture(pointer)
    app.shift(e.shiftKey)
    app.pointer('down',...point(e))
    refresh()
  }
  canvas.onpointermove=e=>{
    if(pointer!==null&&e.pointerId!==pointer)return
    app.pointer('move',...point(e))
    refresh()
  }
  canvas.onpointerleave=()=>{if(pointer===null){app.pointer('leave',0,0);refresh()}}
  function end(e){
    if(e.pointerId!==pointer)return
    pointer=null
    app.pointer(e.type==='pointerup'?'up':'cancel',...point(e))
    refresh(true)
  }
  canvas.onpointerup=canvas.onlostpointercapture=canvas.onpointercancel=end
  canvas.ondblclick=e=>{
    e.preventDefault()
    app.pointer('double',...point(e))
    refresh()
  }
  canvas.onwheel=e=>{
    e.preventDefault()
    app.wheel(...point(e),e.deltaY*(e.deltaMode===1?20:e.deltaMode===2?HEIGHT:1))
    refresh()
  }
  window.addEventListener('keydown',e=>{
    if(e.isComposing||composing||e.keyCode===229)return
    const ctrl=e.ctrlKey||e.metaKey
    const key=e.key.length===1?e.key.toLowerCase():e.key
    if(key==='Shift'){app.shift(true);return}
    if(ctrl&&['x','c','v'].includes(key))return
    if(ctrl&&!['a','b','i','u','h','z','y','1','2','3','4','Enter','Home','End','ArrowUp','ArrowDown'].includes(key))return
    if(!ctrl&&e.key.length===1&&document.activeElement===input)return
    if(!ctrl&&['Control','Meta','Alt','F5','F12'].includes(key))return
    e.preventDefault()
    app.key(key,ctrl,e.shiftKey)
    refresh(true)
  })
  window.addEventListener('keyup',e=>{if(e.key==='Shift')app.shift(false)})
  input.addEventListener('compositionstart',()=>{composing=true})
  input.addEventListener('compositionupdate',e=>{app.composition(e.data);refresh()})
  input.addEventListener('compositionend',e=>{
    composing=false
    app.composition('')
    if(e.data)app.text(e.data)
    input.value=''
    refresh(true)
  })
  input.oninput=e=>{
    if(composing||e.isComposing)return
    if(input.value)app.text(input.value)
    input.value=''
    refresh(true)
  }
  input.onbeforeinput=e=>{
    if(composing||e.isComposing)return
    const key={deleteContentBackward:'Backspace',deleteContentForward:'Delete',insertLineBreak:'Enter'}[e.inputType]
    if(key){e.preventDefault();app.key(key,false,false);refresh(true)}
  }
  for(const type of ['copy','cut'])window.addEventListener(type,e=>{
    const text=app.selection()
    if(!text)return
    e.clipboardData.setData('text/plain',text)
    e.preventDefault()
    if(type==='cut'){app.cut();refresh(true)}
  })
  window.addEventListener('paste',e=>{
    e.preventDefault()
    app.text(e.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n'))
    refresh(true)
  })
  document.addEventListener('visibilitychange',()=>{if(document.hidden){app.blur();refresh()}})
  window.addEventListener('blur',()=>{
    pointer=null
    composing=false
    app.blur()
    refresh(true)
  })
  window.addEventListener('focus',()=>{if(!frame)frame=requestAnimationFrame(paint)})
  window.addEventListener('pagehide',save)
}
async function init(mode){
  const gpu=mode==='webgpu'
  const lib=gpu?studio_gpu:studio_gl
  await lib({module_or_path:decode(mode)})
  const next=canvas.cloneNode(false)
  canvas.replaceWith(next);canvas=next
  const [w,h]=pixelSize(next)
  next.width=w;next.height=h
  const target=next.transferControlToOffscreen()
  let raster
  if(gpu)raster=await lib.Raster.forCanvas(target,WIDTH,HEIGHT,true)
  else{
    const gl=target.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false})
    if(!gl)throw Error('WebGL2 unavailable')
    raster=new lib.Raster(w,h,WIDTH,HEIGHT,true,gl)
  }
  app=new lib.Studio(raster,decode('font'),query.has('all'))
  if(!query.has('temporary')){
    try{const data=localStorage.getItem(storageKey);if(data)app.load(data)}
    catch(e){ready.storageError=String(e)}
  }
  const tab=['board','doc','feed','video'].indexOf(query.get('tab'))
  if(tab>=0)app.switch(tab)
  paint()
  trackResolution(target)
  ready.backend=mode
}
async function start(){
  const mode=query.get('mode')
  if(mode)await init(mode)
  else if(navigator.gpu){
    try{await init('webgpu')}catch(e){console.warn('WebGPU',e);await init('webgl2')}
  }else await init('webgl2')
  connect()
  notice.hidden=true
  ready.ready=true
  delete window.payload
}
window.addEventListener('error',e=>fail(e.error??e))
window.addEventListener('unhandledrejection',e=>fail(e.reason))
start().catch(fail)
