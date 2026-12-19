import {W,H,createBoard,camera,visible,lines,toWorld} from '../../benchmarks/flowboard/ten-k/model.js'
import {makeSkins} from '../../benchmarks/flowboard/ten-k/skins.js'
import {illustration} from './art.js'
import {memoryPanel} from './memory-panel.js'

const $=id=>document.getElementById(id)
const stage=$('stage')
const modes={filter:[6,.35,0],frosted:[14,1.2,0],liquid:[1,1.15,26]}
const fields=['sigma','saturation','refraction']
const value=name=>Number($(name).value)
const loaded=new Map()
const bytes=key=>Uint8Array.fromBase64?Uint8Array.fromBase64(payload[key]):Uint8Array.from(atob(payload[key]),c=>c.charCodeAt(0))
const art=illustration()
const demo=window.materialLab={ready:false,submits:0,composites:0,visible:0,
  inspect:()=>({kind,scene,lenses,light,press,scale:v?.scale,layers:config()}),
  get surface(){return surface},
  resources:()=>({...JSON.parse(surface.resourceStats()),wasmBytes:rendererMemory.buffer.byteLength}),
  step:phase=>step(phase)}
let rendererMemory
let canvas,surface,gl,mode,request=0,frame=0,uploaded=0,gesture=null
let scene='art',kind='liquid',light,press,lenses,board,skins,v

function home(){
  lenses=[
    {x:232,y:206,width:423,height:290,radius:100},
    {x:678,y:262,width:200,height:200,radius:100}
  ]
  light=[-.57,-.82]
  press=0
  if(board)v=camera(board,false)
}
function config(){
  if($('bypass').checked)return []
  const common={kind,sigma:value('sigma'),saturation:value('saturation')}
  if(kind==='liquid'){
    Object.assign(common,{refraction:value('refraction'),light,press})
    if($('merge').checked)return [{...common,...lenses[0],secondary:lenses[1],merge:93}]
  }
  return lenses.map(shape=>({...common,...shape}))
}
function report(e){
  demo.ready=false
  demo.error=e.message??String(e)
  $('status').textContent='渲染失败 · '+demo.error+' · 可切换绘制后端重试'
}
function present(){
  if(!surface)return
  surface.setMaterials(JSON.stringify(config()))
  surface.presentMaterials()
  demo.composites++
}
function animate(){
  if(frame)return
  frame=requestAnimationFrame(()=>{
    frame=0
    const target=gesture?.lens?1:0
    press+=.34*(target-press)
    if(Math.abs(target-press)<.005)press=target
    present()
    if(press!==target)animate()
  })
}
function upload(id,img){
  surface.asset(id,img.width,img.height,new Uint8Array(img.data.buffer,img.data.byteOffset,img.data.byteLength))
}
function draw(){
  if(!surface)return
  surface.setMaterials(JSON.stringify(config()))
  if(scene==='art'){
    surface.drawSprites(new Float32Array([1,0,0,W,H,1]),0,0,0,0)
    demo.visible=0
  }else{
    if(!board){
      const core=new WebAssembly.Instance(new WebAssembly.Module(bytes('core')),{}).exports
      board=createBoard(10000,core)
      skins=makeSkins(bytes('glyphs'),bytes('font'))
      v=camera(board,false)
    }
    const list=visible(board,v)
    demo.visible=list.length
    $('fit').textContent=v.scale<.4?'回到近景':'查看全图'
    const packet=[-1,0,0,W,H,1]
    for(const segment of lines(board,v))packet.push(0,...segment,1)
    for(const card of list)for(const part of skins.parts(card)){
      const img=skins.images[part.asset]
      packet.push(part.asset+1,v.x+(card.x+part.x)*v.scale,v.y+(card.y+part.y)*v.scale,
        img.width*v.scale,img.height*v.scale,1)
    }
    while(uploaded<skins.images.length){
      upload(uploaded+1,skins.images[uploaded])
      uploaded++
    }
    surface.drawSprites(new Float32Array(packet),0,0,0,0)
  }
  demo.submits++
  $('status').textContent=(mode==='wgpu'?'WebGPU':'WebGL2')+' · Rust'+
    (scene==='board'?' · 可见 '+demo.visible.toLocaleString('en-US')+' / 10,000':'')
}
function controls(){
  for(const key of fields){
    $(key+'Value').value=key==='saturation'?value(key).toFixed(2):String(value(key))
    $(key).disabled=$('bypass').checked||(key==='refraction'&&kind!=='liquid')
  }
  $('merge').disabled=$('bypass').checked||kind!=='liquid'
  for(const b of document.querySelectorAll('[data-material]'))b.setAttribute('aria-pressed',String(b.dataset.material===kind))
  for(const b of document.querySelectorAll('[data-scene]'))b.setAttribute('aria-pressed',String(b.dataset.scene===scene))
}
function select(next){
  kind=next
  fields.forEach((name,i)=>$(name).value=modes[kind][i])
  $('bypass').checked=false
  controls()
  present()
}
function point(e){
  const b=canvas.getBoundingClientRect()
  return [(e.clientX-b.left)*W/b.width,(e.clientY-b.top)*H/b.height]
}
function pick(x,y){
  if($('bypass').checked)return
  return lenses.findLast(l=>{
    const u=x-Math.max(l.x+l.radius,Math.min(l.x+l.width-l.radius,x))
    const t=y-Math.max(l.y+l.radius,Math.min(l.y+l.height-l.radius,y))
    return u*u+t*t<=l.radius*l.radius
  })
}
function bind(){
  canvas.onpointerdown=e=>{
    if(!demo.ready||gesture||e.button!==0)return
    const [x,y]=point(e),lens=pick(x,y)
    if(!lens&&scene!=='board')return
    gesture={id:e.pointerId,x,y,lens,origin:lens?{...lens}:v}
    canvas.setPointerCapture(e.pointerId)
    canvas.style.cursor='grabbing'
    animate()
  }
  canvas.onpointermove=e=>{
    if(!demo.ready)return
    const [x,y]=point(e)
    if(gesture){
      if(e.pointerId!==gesture.id)return
      const {lens,origin}=gesture
      const left=origin.x+x-gesture.x,top=origin.y+y-gesture.y
      if(!lens){
        v={...origin,x:left,y:top}
        draw()
        return
      }
      lens.x=Math.max(60-lens.width,Math.min(W-60,left))
      lens.y=Math.max(60-lens.height,Math.min(H-60,top))
    }else{
      canvas.style.cursor=pick(x,y)||scene==='board'?'grab':'default'
      if(kind!=='liquid'||$('bypass').checked)return
    }
    const a=x-W/2,b=y-H/2,length=Math.max(20,Math.hypot(a,b))
    light=[a/length,b/length]
    animate()
  }
  canvas.onpointerup=canvas.onlostpointercapture=canvas.onpointercancel=e=>{
    if(e.pointerId!==gesture?.id)return
    gesture=null
    canvas.style.cursor='grab'
    animate()
  }
  canvas.onwheel=e=>{
    if(scene!=='board'||gesture||!demo.ready)return
    e.preventDefault()
    const [x,y]=point(e),[a,b]=toWorld(v,x,y)
    const scale=Math.max(camera(board,true).scale,Math.min(3,v.scale*Math.exp(-e.deltaY*.002)))
    v={x:x-a*scale,y:y-b*scale,scale}
    draw()
  }
}
async function start(next){
  const token=++request
  demo.ready=false
  delete demo.error
  $('status').textContent='正在初始化绘制后端…'
  gesture=null
  cancelAnimationFrame(frame)
  frame=press=0
  surface?.free()
  surface=null
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  gl=null
  mode=next
  canvas=canvas?.cloneNode(false)??stage.querySelector('canvas')
  stage.replaceChildren(canvas)
  const gpu=mode==='wgpu'
  const api=gpu?wgpu_bindings:rustgpu_bindings
  if(!loaded.has(next))loaded.set(next,api({module_or_path:bytes(next)}).catch(e=>{loaded.delete(next);throw e}))
  try{
    const wasm=await loaded.get(next)
    if(token!==request)return
    rendererMemory=wasm.memory
    const target=canvas.transferControlToOffscreen()
    if(!gpu){
      gl=target.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false})
      if(!gl)throw Error('WebGL2 不可用')
    }
    const raster=gpu?await api.Raster.forCanvas(target,W,H,true):new api.Raster(W,H,W,H,true,gl)
    if(token!==request){raster.free();return}
    surface=raster
    demo.backend=gpu?raster.backend():'WebGL2'
    uploaded=1
    upload(1,art)
    bind()
    draw()
    demo.ready=true
    meter.update()
  }catch(e){if(token===request)report(e)}
}
window.addEventListener('error',e=>report(e.error??e))
window.addEventListener('unhandledrejection',e=>report(e.reason))
// Exercise the same state changes for manual playback and process sampling.
// Only loading the board or changing its camera requires a scene submission.
function step(phase){
  if(!demo.ready)throw Error('Renderer is not ready')
  if(phase==='plain'||phase==='bypass'||phase==='release'){
    $('bypass').checked=true
    if(phase==='plain'){
      home()
      scene='art'
      draw()
    }else present()
    if(phase!=='bypass')surface.releaseMaterialCache()
  }else if(phase==='near'||phase==='all'){
    scene='board'
    if(board)v=camera(board,phase==='all')
    $('merge').checked=true
    select('liquid')
    draw()
    if(phase==='all'&&demo.visible!==board.count){v=camera(board,true);draw()}
  }else{
    if(phase!=='merged'&&!Object.hasOwn(modes,phase))throw Error('Unknown phase')
    $('merge').checked=phase==='merged'
    select(phase==='merged'?'liquid':phase)
  }
  controls()
  meter.update()
  return demo.resources()
}
const meter=memoryPanel(demo)
for(const b of document.querySelectorAll('[data-material]'))b.onclick=()=>select(b.dataset.material)
for(const b of document.querySelectorAll('[data-scene]'))b.onclick=()=>{
  scene=b.dataset.scene
  controls()
  draw()
}
for(const key of [...fields,'merge','bypass'])$(key).oninput=()=>{controls();present()}
$('reset').onclick=()=>{
  home()
  $('merge').checked=true
  select('liquid')
  if(scene==='board')draw()
}
$('engine').onchange=e=>start(e.target.value)
$('fit').onclick=()=>{
  if(!demo.ready||!board)return
  v=camera(board,v.scale>=.4)
  draw()
}
home()
const query=new URLSearchParams(location.search)
if(query.get('scene')==='board')scene='board'
select(Object.hasOwn(modes,query.get('material'))?query.get('material'):'liquid')
if(query.has('plain')){$('bypass').checked=true;controls()}
const preferred=query.get('mode')
$('engine').value=preferred==='rustgpu'||(!navigator.gpu&&preferred!=='wgpu')?'rustgpu':'wgpu'
start($('engine').value).then(()=>{
  if(!preferred&&demo.error&&mode==='wgpu'){
    $('engine').value='rustgpu'
    start('rustgpu')
  }
})
