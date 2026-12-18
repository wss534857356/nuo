import {boot} from '../direct/host.js'
import {rustPainter} from './raster.js'
import {createBoardText} from './board-text.js'

const get=id=>document.getElementById(id)
const stage=get('stage'),overview=get('overview'),status=get('status')
const data=JSON.parse(get('assets').textContent)
get('assets').remove()
const query=new URLSearchParams(location.search)
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
// The editor and the rendering surface have separate lifetimes. The model
// survives renderer switches, including the undo history of all 200 cards.
const session={}
let text
const names={wgpu:'Nuo · WebGPU',rustgpu:'Nuo · WebGL2',cpui:'CPUI',skcpu:'CanvasKit CPU',skgpu:'CanvasKit WebGL2',
  pixigl:'PixiJS · WebGL2',pixigpu:'PixiJS · WebGPU'}
const measuring=query.has('measure')
const buttons=[...document.querySelectorAll('button[data-mode]')]
let mode=buttons.some(b=>b.dataset.mode===query.get('mode'))?query.get('mode'):
  buttons.find(b=>b.getAttribute('aria-pressed')==='true').dataset.mode
overview.checked=!query.has('viewport')
const incrementalToggle=get('incremental')??document.createElement('input')
const outline=get('outline')??document.createElement('input')
incrementalToggle.checked=!query.has('full')
outline.checked=query.has('outline')
let cancel
function report(){
  if(!data.compare){
    get('portable').hidden=mode!=='wgpu'
    get('reference').hidden=mode==='wgpu'
  }
  const samples=data.summary?.[overview.checked?'all':'viewport']
  for(const b of buttons)b.setAttribute('aria-pressed',b.dataset.mode===mode)
  for(const row of document.querySelectorAll('tr[data-row]')){
    const key=row.dataset.row==='skcpu'&&query.has('legacy')?'legacy':row.dataset.row
    row.setAttribute('aria-current',row.dataset.row===mode)
    for(const cell of row.querySelectorAll('[data-field]')){
      const metric=cell.dataset.field
      cell.textContent=samples?.[key]?samples[key][metric].toFixed(['move','p95'].includes(metric)?2:1):'—'
    }
  }
  const selected=samples?.[mode==='skcpu'&&query.has('legacy')?'legacy':mode]
  if(data.compare){
    const gl=mode==='rustgpu'||mode==='pixigl'
    const nuo=gl?samples?.rustgpu:samples?.wgpu,pixi=gl?samples?.pixigl:samples?.pixigpu
    get('finding').textContent=nuo&&pixi?
      (data.match?'':'历史构建 · ')+(gl?'WebGL2':'WebGPU')+' 下改名提交中位数为 Nuo '+
        nuo.edit.toFixed(1)+' ms，PixiJS '+pixi.edit.toFixed(1)+' ms。':'双击卡片改名，切换绘制方式会保留当前白板。'
    return
  }
  get('finding').textContent=!incrementalToggle.checked||(!selected&&query.has('legacy'))?'当前采用对照路径，表中数据仅供局部重绘参考。':
    selected?(data.match?'':'历史构建 · ')+names[mode]+' 按下 '+
    selected.down.toFixed(1)+' ms，移动一步 '+selected.move.toFixed(2)+' ms，松开 '+
    selected.up.toFixed(1)+' ms。':'请先运行基准测试生成数据。'
}
function start(){
  cancel?.()
  report()
  const view=mode
  const canvas=document.createElement('canvas')
  canvas.width=1140
  canvas.height=740
  canvas.setAttribute('aria-label','纸间白板，双击卡片改名，拖动卡片或从圆点拉线')
  stage.dataset.ready='false'
  const damage=document.createElement('div')
  damage.id='damage'
  damage.hidden=true
  stage.replaceChildren(canvas,damage)
  if(!data.compare)for(const id of ['area','painted','draws','instances','upload','web-backend','step'])get(id).textContent='—'
  status.textContent='正在启动 '+names[view]+'…'
  get('retry').hidden=true
  const width=overview.checked?4160:1140,height=overview.checked?1760:740
  const scale=Math.min(canvas.width/width,canvas.height/height)
  const ox=(canvas.width-width*scale)/2,oy=(canvas.height-height*scale)/2
  const incremental=incrementalToggle.checked
  const partialUpload=view==='skcpu'&&!query.has('legacy')
  const trace=window.experiment={mode:view,width,height,scale,ox,oy,inputs:data.inputs,incremental,partialUpload,sent:0,events:[]}
  if(measuring)Object.defineProperty(trace,'liveText',{get:()=>text.stats()})
  const listeners=new AbortController()
  const {signal}=listeners
  let host,active,last,at,down,tap,editor
  const timer=setTimeout(()=>fail('启动超时'),30000)
  cancel=()=>{
    // Context loss disposes the Rust object immediately. Retry also tears
    // down the previous route, so disposal must be idempotent.
    if(signal.aborted)return
    clearTimeout(timer)
    finish(false)
    listeners.abort()
    host?.dispose()
  }
  function fail(error){
    if(signal.aborted)return
    cancel()
    trace.error=String(error)
    stage.dataset.ready='false'
    status.textContent=names[view]+' 启动或绘制失败，'+trace.error
    get('retry').hidden=false
    console.error(error)
  }
  function readouts(s){
    if(data.compare)return
    const {dirty,painted,total,draws}=s.paint
    const [x,y,right,bottom]=dirty??[0,0,canvas.width,canvas.height]
    const w=(right-x)/canvas.width,h=(bottom-y)/canvas.height
    get('area').textContent=(w*h*100).toFixed(2)+'%'
    get('painted').textContent=painted+' / '+total
    get('draws').textContent=view==='wgpu'?String(draws+1):draws??'—'
    if(view==='wgpu'){
      get('web-backend').textContent=s.backend==='BrowserWebGpu'?'WebGPU':s.backend
      get('instances').textContent=s.paint.instances.toLocaleString('en-US')
      get('upload').textContent=(s.paint.uploadedBytes/1024).toFixed(1)+' KiB'
    }
    damage.hidden=!dirty||!outline.checked
    if(!damage.hidden)Object.assign(damage.style,{left:x/canvas.width*100+'%',top:y/canvas.height*100+'%',
      width:w*100+'%',height:h*100+'%'})
  }
  outline.addEventListener('change',()=>{if(trace.last)readouts(trace.last)},{signal})
  function receive(message){
    if(signal.aborted || message.type==='handled')return
    if(message.type==='error'){fail(message.message);return}
    const now=performance.now()
    if(measuring)trace.receivedAt=now
    const s=trace.last=message.stats
    if(!s.patch){
      const stats=trace.text=text.stats()
      if(!data.compare)get('glyphs').textContent=String(stats.glyphs)
    }
    if((view==='skgpu'&&s.backend!=='WebGL2')||(view==='rustgpu'&&s.backend!=='Rust WebGL2')){
      fail('未获得 WebGL2 上下文，请选择 CPU 模式')
      return
    }
    const elapsed=now-at
    if(!measuring)readouts(s)
    if(measuring&&s.seq){
      const e=trace.events[s.seq-1]
      e.elapsed=elapsed
      e.stats=s
    }
    if(stage.dataset.ready!=='true'){
      clearTimeout(timer)
      stage.dataset.ready='true'
      status.textContent=names[view]+' · 已就绪'
    }else if(!measuring&&s.patch){
      if(!data.compare&&view==='wgpu')get('step').textContent=elapsed.toFixed(2)+' ms'
      status.textContent=names[view]+' · 最近一步提交 '+elapsed.toFixed(2)+' ms'
    }
  }
  function send(phase,x,y,time){
    const e=last={phase,x,y,seq:++trace.sent}
    at=time
    if(measuring)trace.events.push(e)
    try{host.dispatch(e)}catch(e){fail(e)}
  }
  function finish(commit){
    if(!editor)return
    const {field,card,observer}=editor
    editor=null
    observer.disconnect()
    const value=field.value
    field.remove()
    if(commit&&value.trim()&&value!==card.value){
      host.rename(card.id,value)
      status.textContent='已更新标题 · 可撤销'
    }else status.textContent=names[view]+' · 已就绪'
  }
  function edit(card){
    const field=document.createElement('input')
    field.id='card-editor'
    field.maxLength=80
    field.autocomplete='off'
    field.setAttribute('aria-label','卡片标题')
    field.value=card.value
    field.dataset.card=card.id
    let composing=false
    const place=()=>{
      const sx=stage.clientWidth/canvas.width,sy=stage.clientHeight/canvas.height
      const centerX=(ox+(card.x+card.width/2)*scale)*sx
      const centerY=(oy+(card.y+card.height/2)*scale)*sy
      const w=Math.min(stage.clientWidth-12,Math.max(190,card.width*scale*sx-12))
      const h=Math.max(40,card.height*scale*sy*.56)
      field.style.width=w+'px'
      field.style.height=h+'px'
      field.style.left=Math.max(6,Math.min(centerX-w/2,stage.clientWidth-w-6))+'px'
      field.style.top=Math.max(6,Math.min(centerY-h/2,stage.clientHeight-h-6))+'px'
    }
    const observer=new ResizeObserver(place)
    editor={field,card,observer}
    field.oncompositionstart=()=>{composing=true}
    field.oncompositionend=()=>{composing=false}
    field.onkeydown=e=>{
      e.stopPropagation()
      if(composing||e.isComposing||e.keyCode===229)return
      if(e.key==='Enter'||e.key==='Escape'){
        e.preventDefault()
        finish(e.key==='Enter')
      }
    }
    field.onblur=()=>finish(true)
    stage.append(field)
    place()
    observer.observe(stage)
    field.focus({preventScroll:true})
    field.select()
    status.textContent='正在编辑 · 回车保存，Esc 取消'
  }
  function input(event,phase){
    const time=performance.now()
    if(!host||stage.dataset.ready!=='true')return
    if(phase==='down'){
      if(active!=null||!event.isPrimary||event.button!==0)return
      finish(true)
      down={x:event.clientX,y:event.clientY}
      active=event.pointerId
      canvas.setPointerCapture(active)
    }else if(active!==event.pointerId)return
    if(event.cancelable)event.preventDefault()
    if(phase==='cancel'||phase==='up')active=null
    const bounds=canvas.getBoundingClientRect()
    const x=((event.clientX-bounds.left)*canvas.width/bounds.width-ox)/scale
    const y=((event.clientY-bounds.top)*canvas.height/bounds.height-oy)/scale
    if(Math.hypot(event.clientX-down.x,event.clientY-down.y)>3)down.moved=true
    send(phase,x,y,time)
    if(phase==='up'&&!down.moved){
      const card=host.editAt(x,y)
      if(card&&tap?.id===card.id&&time-tap.time<520&&
        Math.hypot(event.clientX-tap.x,event.clientY-tap.y)<8){
        tap=null
        edit(card)
      }else tap=card?{...down,id:card.id,time}:null
    }else if(phase==='cancel'||down.moved)tap=null
  }
  function abortDrag(){
    if(active!=null){
      active=null
      send('cancel',last.x,last.y,performance.now())
    }
  }
  for(const phase of ['down','move','up','cancel'])
    canvas.addEventListener('pointer'+phase,e=>input(e,phase),{signal})
  canvas.addEventListener('lostpointercapture',abortDrag,{signal})
  window.addEventListener('blur',abortDrag,{signal})
  window.addEventListener('keydown',e=>{
    if(editor||e.isComposing)return
    if(e.key==='Escape')abortDrag()
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&!e.shiftKey&&active==null&&host){
      e.preventDefault()
      host.undo()
    }
  },{signal})
  async function init(){
    text??=createBoardText(glyphs_bindings,decode(data.glyphs),decode(data.font))
    data.glyphs=data.font=null
    const key=view==='cpui'||view==='rustgpu'||view==='wgpu'?view:'sk'
    const pixi=view==='pixigl'||view==='pixigpu'
    if(pixi&&NuoPixi.VERSION!==data.inputs.pixiVersion)throw Error('PixiJS version mismatch')
    const kit=pixi?null:data[key]?Uint8Array.from(atob(data[key]),c=>c.charCodeAt(0)).buffer:
      await fetch(key+'.wasm',{signal}).then(r=>{
        if(!r.ok)throw Error('HTTP '+r.status)
        return r.arrayBuffer()
      })
    if(signal.aborted)return
    const instance=await boot({core:data.core,kit,logo:data.logo,width,height,text,session,software:view==='skcpu',
      partialUpload,pixiGPU:view==='pixigpu',gpu:view==='rustgpu',portable:view==='wgpu',onLost:()=>fail('WebGL2 上下文丢失，请重试或切换到 CPU'),
      incremental,mode:'main',target:canvas.transferControlToOffscreen()},receive,
      pixi?NuoPixi.painter:key==='sk'?undefined:rustPainter)
    if(signal.aborted)instance.dispose()
    else host=instance
  }
  init().catch(fail)
}
for(const button of buttons)button.onclick=()=>{mode=button.dataset.mode;start()}
get('retry').onclick=overview.onchange=incrementalToggle.onchange=start
start()
