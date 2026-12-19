import {W,H,DX,DY,createBoard,commit,visible,pick,reactBoard,toScreen,toWorld} from '../../benchmarks/flowboard/ten-k/model.js'
import {makeSkins} from '../../benchmarks/flowboard/ten-k/skins.js'
import {createNuo} from '../../benchmarks/flowboard/ten-k/nuo.js'
import {makeSelection} from './selection.js'

const stage=document.querySelector('main'),canvas=stage.querySelector('canvas')
const selection=makeSelection(stage)
const bytes=key=>Uint8Array.fromBase64(window.payload[key])
let board,engine,v,list=[],gesture,editor,space=false
const undo=[]
const app=window.cards={
  ready:false,
  inspect:()=>({count:board.count,visible:list.length,selected:selection.ids(),...v,
    center:toScreen(v,board.cards[board.center]),title:board.cards[board.center].title}),
  items:()=>board.cards
}
function fail(error){
  app.error=error.message??String(error)
  console.error(error)
}
const root=reactBoard(next=>{
  board=next
  paint()
  app.ready=true
},fail)

// Keep the same 10,000 objects throughout. Arrange the central 100 in
// eleven rows with one empty edit destination and a 3 x 3 landing area.
function arrange(initial){
  const {center,cols,width,height,cards}=initial
  const cluster=[]
  for(let row=-5;row<5;row++)for(let col=-5;col<5;col++){
    const id=center+row*cols+col
    if(id!==center)cluster.push(cards[id])
  }
  const edits=[]
  for(let row=0;row<11;row++)for(let col=0;col<10;col++){
    if((row===4&&col===5)||(row>=7&&row<=9&&col>=6&&col<=8))continue
    const c=row===5&&col===4?cards[center]:cluster.shift()
    edits.push({...c,x:width/2+(col-4.5)*DX,y:height/2+(row-5)*134})
  }
  if(cluster.length||edits.length!==100||cols!==100)throw Error('Unexpected layout')
  return commit(initial,edits,{edges:[]})
}
function paint(scene=board,moving=null,op='draw'){
  list=visible(scene,v,moving)
  engine.draw({list,moving,op,v,segments:[]})
  selection.paint(list,v)
}
function change(next){
  if(next===board)return paint()
  undo.push(board)
  if(undo.length>50)undo.shift()
  root.render(next)
}
function endEdit(save){
  if(!editor)return
  const {input,card}=editor
  editor=null
  const title=input.value.trim()
  input.remove()
  if(save&&title&&title!==card.title)change(commit(board,[{...card,title}]))
}
function edit(card){
  selection.clear()
  const input=document.createElement('input')
  editor={card,input}
  const [cx,cy]=toScreen(v,card),k=stage.clientWidth/W
  const fs=Math.min(45,Math.max(16,19*v.scale*k)),width=Math.min(stage.clientWidth,fs*6.4)
  const x=Math.min(stage.clientWidth-width/2,Math.max(width/2,cx*k+27*v.scale*k))
  const y=Math.min(stage.clientHeight-fs,Math.max(fs,(cy-2*v.scale)*k))
  Object.assign(input.style,{width:width+'px',height:fs*1.38+'px',fontSize:fs+'px',left:x+'px',top:y+'px'})
  input.value=card.title
  input.maxLength=120
  input.setAttribute('aria-label','修改卡片标题')
  input.onblur=()=>endEdit(true)
  input.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return
    if(e.key==='Enter'||e.key==='Escape'){
      e.preventDefault()
      endEdit(e.key==='Enter')
      canvas.focus({preventScroll:true})
    }
  }
  stage.append(input)
  input.focus({preventScroll:true})
  input.select()
}
function point(e){
  const r=canvas.getBoundingClientRect()
  return [(e.clientX-r.left)*W/r.width,(e.clientY-r.top)*H/r.height]
}
function release(){
  gesture=null
  canvas.style.cursor='default'
}
function cancel(){
  if(!gesture)return
  selection.cancel()
  v=gesture.v
  release()
  paint()
}
canvas.onpointerdown=e=>{
  if(!app.ready||gesture||e.button!==0)return
  endEdit(true)
  canvas.setPointerCapture(e.pointerId)
  const [x,y]=point(e),card=pick(list,...toWorld(v,x,y))
  let type='pan'
  if(!space){
    if(!card){
      type='select'
      selection.begin([x,y])
    }else if(selection.has(card.id)){
      type='group'
      selection.startDrag(board)
    }else{
      type='single'
      selection.clear()
    }
  }
  gesture={type,card,x,y,v,id:e.pointerId}
  canvas.style.cursor=type==='select'?'crosshair':'grabbing'
  if(type==='single')paint(board,card,'down')
}
canvas.onpointermove=e=>{
  if(gesture?.id!==e.pointerId)return
  const [x,y]=point(e),g=gesture,dx=x-g.x,dy=y-g.y
  if(g.type==='pan'){
    v={...v,x:g.v.x+dx,y:g.v.y+dy}
    paint()
  }else if(g.type==='select'){
    selection.update([x,y],list,v)
    selection.paint(list,v)
  }else if(g.type==='group'){
    paint(selection.drag(dx,dy,v))
  }else{
    g.moving={...g.card,x:g.card.x+dx/v.scale,y:g.card.y+dy/v.scale}
    paint(board,g.moving,'drag')
  }
}
canvas.onpointerup=e=>{
  if(gesture?.id!==e.pointerId)return
  const {type,moving}=gesture
  release()
  if(type==='group')return change(selection.finish())
  if(type==='select')selection.end()
  if(moving){
    const top=[...board.top.filter(id=>id!==moving.id),moving.id]
    return change(commit(board,[moving],{top}))
  }
  paint()
}
canvas.onlostpointercapture=canvas.onpointercancel=cancel
canvas.ondblclick=e=>{
  if(gesture||space||!app.ready)return
  const card=pick(list,...toWorld(v,...point(e)))
  if(card)edit(card)
}
canvas.onwheel=e=>{
  e.preventDefault()
  if(!app.ready||gesture)return
  endEdit(true)
  const [x,y]=point(e),[wx,wy]=toWorld(v,x,y)
  const scale=Math.min(4,Math.max(.04,v.scale*Math.exp(-e.deltaY*.002)))
  v={scale,x:x-wx*scale,y:y-wy*scale}
  paint()
}
window.onkeydown=e=>{
  if(!app.ready||editor||e.target.tagName==='INPUT')return
  if(e.code==='Space'){space=true;e.preventDefault()}
  if(e.key==='Escape'){
    if(gesture)cancel()
    else selection.clear()
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&undo.length&&!gesture){
    e.preventDefault()
    selection.clear()
    root.render(undo.pop())
  }
}
window.onkeyup=e=>{if(e.code==='Space')space=false}
window.onblur=()=>{space=false;cancel()}
async function start(){
  const core=new WebAssembly.Instance(new WebAssembly.Module(bytes('core')),{}).exports
  const skins=makeSkins(bytes('glyphs'),bytes('font'))
  engine=await createNuo(canvas,'rustgpu',bytes('rustgpu'),skins)
  const scene=arrange(createBoard(10000,core)),scale=1.875
  v={scale,x:W/2-scene.width/2*scale,y:H/2-(scene.height/2-67)*scale}
  root.render(scene)
}
start().catch(fail)
