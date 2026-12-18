import {W,H,CW,createBoard,camera,visible,pick,lines,toScreen,toWorld,batchChanges,commit,signature,reactBoard} from './model.js'
import {makeSkins} from './skins.js'
import {createNuo} from './nuo.js'

const $=id=>document.getElementById(id)
const data=window.payload,params=new URLSearchParams(location.search)
const modes=['rustgpu','pixigl','wgpu','pixigpu']
const countButtons=document.querySelectorAll('[data-count]')
const sessions=new Map()
const bytes=key=>Uint8Array.fromBase64?Uint8Array.fromBase64(data[key]):Uint8Array.from(atob(data[key]),c=>c.charCodeAt(0))
const lab=window.lab={ready:false,log:[],inputs:data.inputs,
  inspect:()=>({visible:list.length,hash:signature(board),...v,center:toScreen(v,board.cards[board.center]),edges:board.edges.length}),
  cards:()=>board.cards,stats:()=>skins.stats()}
let core,skins,engine,board,history,root,canvas,v,gesture,moving,preview,editor,space=false
let generation=0,list=[],pending
const labels={start:'加载',near:'近景',fit:'全图',zoom:'缩放',pan:'平移',drag:'拖动',edit:'改名',link:'连线',
  undo:'撤销',batch:'批量修改',reset:'重置',down:'选中',up:'释放',drop:'移动',cancel:'取消'}

function fail(e){
  lab.error=e.message??String(e)
  lab.ready=false
  $('status').textContent='绘制失败，'+lab.error
  $('retry').hidden=false
}
window.addEventListener('error',e=>fail(e.error??e))
window.addEventListener('unhandledrejection',e=>fail(e.reason))
function table(){
  for(const row of document.querySelectorAll('[data-row]')){
    const key=row.dataset.row
    row.setAttribute('aria-current',String(key===lab.mode))
    const stats=data.summary?.[lab.count]?.[$('range').value]?.[key]
    for(const cell of row.querySelectorAll('[data-field]')){
      const k=cell.dataset.field
      cell.textContent=stats?stats[k].toFixed(k==='memory'?0:2):'—'
      cell.title=stats&&k!=='memory'?'P95 '+stats[k+'P95'].toFixed(2)+' ms':''
    }
  }
}
function draw(op,start,changed=0){
  list=visible(board,v,moving)
  const segments=lines(board,v,moving,preview)
  const result=engine.draw({op,list,segments,v,moving})
  const ms=performance.now()-start
  lab.log.push({op,ms,visible:list.length,changed,painted:result.painted})
  if(lab.log.length>2048)lab.log.splice(0,1024)
  $('zoom').textContent=+(100*v.scale).toFixed(1)+'%'
  $('visible').textContent=list.length.toLocaleString('en-US')+' / '+lab.count.toLocaleString('en-US')
  $('undo').disabled=!history.length
  if(!['down','up'].includes(op)){
    $('recent').textContent=labels[op]+(op==='batch'?' · '+changed+' 张':'')
    $('latency').textContent=ms.toFixed(2)+' ms'
  }
}
function render(next,op,start,changed){
  if(op!=='start'&&op!=='undo'){
    history.push({board,changed})
    if(history.length>50)history.shift()
  }
  pending={op,start,changed}
  root.render(next)
}
function finishEditor(save){
  if(!editor)return
  const {input,card}=editor
  editor=null
  const start=performance.now(),title=input.value.trim()
  input.remove()
  if(save&&title&&title!==card.title)render(commit(board,[{...card,title}]),'edit',start,1)
}
function edit(card){
  const [x,y]=toScreen(v,card),b=canvas.getBoundingClientRect()
  const width=Math.min(b.width-8,Math.max(174,200*v.scale*b.width/W))
  const input=document.createElement('input')
  editor={input,card}
  input.id='card-editor'
  input.value=card.title
  input.setAttribute('aria-label','卡片标题')
  input.maxLength=120
  input.style.width=width+'px'
  input.style.height='40px'
  input.style.left=Math.max(4,Math.min(b.width-width-4,x*b.width/W-width/2))+'px'
  input.style.top=Math.max(4,Math.min(b.height-44,y*b.height/H-20))+'px'
  input.onblur=()=>finishEditor(true)
  input.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return
    if(e.key==='Escape'||e.key==='Enter'){
      e.preventDefault()
      finishEditor(e.key==='Enter')
      canvas.focus({preventScroll:true})
    }
  }
  $('stage').append(input)
  input.focus({preventScroll:true})
  input.select()
}
function point(e){
  const r=canvas.getBoundingClientRect()
  return [(e.clientX-r.left)*W/r.width,(e.clientY-r.top)*H/r.height]
}
function zoom(start,x,y,factor){
  const [wx,wy]=toWorld(v,x,y)
  const scale=Math.max(camera(board,true).scale*.7,Math.min(4,v.scale*factor))
  v={scale,x:x-wx*scale,y:y-wy*scale}
  draw('zoom',start)
}
function cancel(){
  if(!gesture)return
  const start=performance.now()
  gesture=moving=preview=null
  canvas.style.cursor='grab'
  draw('cancel',start)
}
function bind(){
  canvas.onpointerdown=e=>{
    if(!lab.ready||gesture||e.button!==0)return
    const start=performance.now()
    finishEditor(true)
    canvas.focus({preventScroll:true})
    canvas.setPointerCapture(e.pointerId)
    const [x,y]=point(e),[wx,wy]=toWorld(v,x,y)
    const card=!space&&pick(list,wx,wy)
    const port=card&&v.scale>=.3&&Math.abs(Math.abs(wx-card.x)-(CW/2-7))<11&&Math.abs(wy-card.y)<11
    gesture={id:e.pointerId,x,y,card,v}
    if(port)preview={id:card.id,side:wx>card.x?1:-1,point:[x,y]}
    else if(card)moving=card
    canvas.style.cursor=port?'crosshair':'grabbing'
    draw('down',start)
  }
  canvas.onpointermove=e=>{
    if(!gesture||gesture.id!==e.pointerId)return
    const start=performance.now()
    const [x,y]=point(e),dx=x-gesture.x,dy=y-gesture.y
    if(preview){
      preview.point=[x,y]
      draw('link',start)
    }else if(moving){
      const {card}=gesture
      moving={...card,x:card.x+dx/v.scale,y:card.y+dy/v.scale}
      draw('drag',start,1)
    }else{
      v={...v,x:gesture.v.x+dx,y:gesture.v.y+dy}
      draw('pan',start)
    }
  }
  canvas.onpointerup=e=>{
    if(!gesture||gesture.id!==e.pointerId)return
    const start=performance.now(),{card}=gesture,drop=moving,wire=preview
    gesture=moving=preview=null
    canvas.style.cursor='grab'
    if(wire){
      const [x,y]=toWorld(v,...point(e))
      const target=pick(list,x,y)
      if(target&&target.id!==card.id){
        const edge={from:card.id,to:target.id,side:wire.side,arrival:x<target.x?-1:1}
        return render(commit(board,[],{edges:[...board.edges,edge]}),'link',start,0)
      }
    }else if(drop&&(card.x!==drop.x||card.y!==drop.y)){
      const top=[...board.top.filter(id=>id!==drop.id),drop.id]
      return render(commit(board,[drop],{top}),'drop',start,1)
    }
    draw('up',start)
  }
  canvas.onpointercancel=canvas.onlostpointercapture=cancel
  canvas.ondblclick=e=>{
    if(!lab.ready||gesture||space)return
    const card=pick(list,...toWorld(v,...point(e)))
    if(card)edit(card)
  }
  canvas.onwheel=e=>{
    e.preventDefault()
    if(!lab.ready||gesture)return
    const start=performance.now()
    finishEditor(true)
    zoom(start,...point(e),Math.exp(-e.deltaY*.002*(e.deltaMode?16:1)))
  }
}
function action(op){
  if(!lab.ready||gesture)return
  const start=performance.now()
  finishEditor(true)
  if(op==='undo'){
    const last=history.pop()
    if(last)render(last.board,op,start,last.changed)
  }else if(op==='batch'){
    const edits=batchChanges(board)
    render(commit(board,edits),op,start,edits.length)
  }else if(op==='zoomIn'||op==='zoomOut')zoom(start,W/2,H/2,op==='zoomIn'?1.25:.8)
  else{
    const next=op==='reset'?createBoard(board.count,core):board
    v=camera(next,op==='fit')
    $('range').value=op==='fit'?'all':'near'
    table()
    if(op==='reset')render(next,op,start,next.count)
    else draw(op,start)
  }
}
for(const key of ['zoomOut','zoomIn','fit','near','batch','undo','reset'])$(key).onclick=()=>action(key)
window.addEventListener('keydown',e=>{
  if(editor||!lab.ready||e.target.tagName==='SELECT'||e.isComposing)return
  if(e.code==='Space'){space=true;e.preventDefault()}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();action('undo')}
  if(e.key==='Escape')cancel()
})
window.addEventListener('keyup',e=>{if(e.code==='Space')space=false})
window.addEventListener('blur',()=>{space=false;cancel()})

async function start(mode,count){
  const token=++generation
  try{
    finishEditor(true)
    if(board)sessions.set(board.count,{board,history,v})
    root?.dispose()
    engine?.dispose()
    root=engine=gesture=moving=preview=null
    Object.assign(lab,{mode,count,ready:false,error:undefined})
    $('engine').value=mode
    for(const b of countButtons)b.setAttribute('aria-pressed',String(Number(b.dataset.count)===count))
    $('status').textContent='正在加载白板…'
    $('retry').hidden=true
    canvas=document.createElement('canvas')
    canvas.width=W
    canvas.height=H
    canvas.tabIndex=0
    canvas.style.cursor='grab'
    canvas.setAttribute('aria-label','可编辑白板')
    $('stage').replaceChildren(canvas)
    core??=new WebAssembly.Instance(new WebAssembly.Module(bytes('core')),{}).exports
    skins??=makeSkins(bytes('glyphs'),bytes('font'))
    const next=mode.startsWith('pixi')?await LargePixi.create(canvas,mode,skins):await createNuo(canvas,mode,bytes(mode),skins)
    if(token!==generation){next.dispose();return}
    engine=next
    lab.backend=engine.backend
    const saved=sessions.get(count)
    board=saved?.board??createBoard(count,core)
    history=saved?.history??[]
    v=saved?.v??camera(board,false)
    $('range').value=v.scale<.3?'all':'near'
    table()
    bind()
    root=reactBoard(state=>{
      board=state
      const {op,start,changed}=pending
      draw(op,start,changed)
      if(op==='start'){
        lab.ready=true
        $('status').textContent='双击卡片编辑标题，拖动圆点连线。滚轮缩放，按住空格拖动画布。'
      }
    },fail)
    render(board,'start',performance.now(),count)
  }catch(e){if(token===generation)fail(e)}
}
$('range').onchange=table
$('engine').onchange=e=>start(e.target.value,lab.count)
$('retry').onclick=()=>start(lab.mode,lab.count)
for(const b of countButtons)b.onclick=()=>start(lab.mode,Number(b.dataset.count))
const count=Number(params.get('count')),mode=params.get('mode')
start(modes.includes(mode)?mode:'rustgpu',[1000,5000,10000].includes(count)?count:10000)
