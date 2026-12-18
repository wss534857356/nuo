import {boot} from '../direct/host.js'
import {cpui} from './raster.js'

const get=id=>document.getElementById(id)
const stage=get('stage'),overview=get('overview'),status=get('status')
const data=JSON.parse(get('assets').textContent)
get('assets').remove()
const query=new URLSearchParams(location.search)
const names={cpui:'CPUI',skcpu:'CanvasKit CPU',skgpu:'CanvasKit WebGL2'}
const measuring=query.has('measure')
let mode=Object.hasOwn(names,query.get('mode'))?query.get('mode'):'cpui'
overview.checked=!query.has('viewport')
const buttons=[...document.querySelectorAll('button[data-mode]')]
let cancel
function report(){
  const samples=data.summary?.[overview.checked?'all':'viewport']
  for(const b of buttons)b.setAttribute('aria-pressed',b.dataset.mode===mode)
  for(const row of document.querySelectorAll('tr[data-row]')){
    const key=row.dataset.row==='skcpu'&&query.has('legacy')?'legacy':row.dataset.row
    row.setAttribute('aria-current',row.dataset.row===mode)
    for(const cell of row.querySelectorAll('[data-field]')){
      const metric=cell.dataset.field
      cell.textContent=samples?samples[key][metric].toFixed(['move','p95'].includes(metric)?2:1):'—'
    }
  }
  const selected=samples?.[mode==='skcpu'&&query.has('legacy')?'legacy':mode]
  get('finding').textContent=selected?(data.match?'':'历史构建 · ')+names[mode]+' 按下 '+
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
  canvas.setAttribute('aria-label','纸间白板，拖动卡片或从圆点拉线')
  stage.dataset.ready='false'
  stage.replaceChildren(canvas)
  status.textContent='正在启动 '+names[view]+'…'
  get('retry').hidden=true
  const width=overview.checked?4160:1140,height=overview.checked?1760:740
  const scale=Math.min(canvas.width/width,canvas.height/height)
  const ox=(canvas.width-width*scale)/2,oy=(canvas.height-height*scale)/2
  const incremental=!query.has('full')
  const partialUpload=view==='skcpu'&&!query.has('legacy')
  const trace=window.experiment={mode:view,width,height,scale,ox,oy,inputs:data.inputs,incremental,partialUpload,sent:0,events:[]}
  const listeners=new AbortController()
  const {signal}=listeners
  let host,active,last,at
  const timer=setTimeout(()=>fail('启动超时'),30000)
  cancel=()=>{
    clearTimeout(timer)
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
  function receive(message){
    if(signal.aborted || message.type==='handled')return
    if(message.type==='error'){fail(message.message);return}
    const now=performance.now()
    const s=trace.last=message.stats
    if(view==='skgpu'&&s.backend!=='WebGL2'){
      fail('未获得 WebGL2 上下文，请选择 CPU 模式')
      return
    }
    const elapsed=now-at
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
      status.textContent=names[view]+' · 最近一步提交 '+elapsed.toFixed(2)+' ms'
    }
  }
  function send(phase,x,y,time){
    const e=last={phase,x,y,seq:++trace.sent}
    at=time
    if(measuring)trace.events.push(e)
    try{host.dispatch(e)}catch(e){fail(e)}
  }
  function input(event,phase){
    const time=performance.now()
    if(!host||stage.dataset.ready!=='true')return
    if(phase==='down'){
      if(active!=null||!event.isPrimary||event.button!==0)return
      active=event.pointerId
      canvas.setPointerCapture(active)
    }else if(active!==event.pointerId)return
    if(event.cancelable)event.preventDefault()
    if(phase==='cancel'||phase==='up')active=null
    const bounds=canvas.getBoundingClientRect()
    const x=((event.clientX-bounds.left)*canvas.width/bounds.width-ox)/scale
    const y=((event.clientY-bounds.top)*canvas.height/bounds.height-oy)/scale
    send(phase,x,y,time)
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
  window.addEventListener('keydown',e=>{if(e.key==='Escape')abortDrag()},{signal})
  async function init(){
    const key=view==='cpui'?'cpui':'sk'
    const kit=data[key]?Uint8Array.from(atob(data[key]),c=>c.charCodeAt(0)).buffer:
      await fetch(key+'.wasm',{signal}).then(r=>{
        if(!r.ok)throw Error('HTTP '+r.status)
        return r.arrayBuffer()
      })
    if(signal.aborted)return
    const instance=await boot({core:data.core,kit,logo:data.logo,width,height,software:view==='skcpu',
      partialUpload,
      incremental,mode:'main',target:canvas.transferControlToOffscreen()},receive,view==='cpui'?cpui:undefined)
    if(signal.aborted)instance.dispose()
    else host=instance
  }
  init().catch(fail)
}
for(const button of buttons)button.onclick=()=>{mode=button.dataset.mode;start()}
get('retry').onclick=overview.onchange=start
start()
