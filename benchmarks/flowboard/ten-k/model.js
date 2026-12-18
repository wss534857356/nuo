import {createElement as h} from 'react'
import {createRenderer} from '@nuo/renderer/reconciler'
import {layoutPacket} from '../core/build/extended/layout.ts'

export const W=1140,H=740,CW=216,CH=90,DX=258,DY=124
export const labels=['灵感','调研','草图','原型','反馈','方案']
export const special='产品方案'
let mount

// Each card is a real keyed React host node. PUI1 lays out rows and cards,
// independently of any graphics API. Labels have a fixed slot inside the card.
export function createBoard(count,core){
  const cols=Math.ceil(Math.sqrt(count*W*DY/(H*DX)))
  const rows=Math.ceil(count/cols)
  const width=cols*DX,height=rows*DY
  const center=Math.floor(rows/2)*cols+Math.floor(cols/2)
  const padding=[0,0,0,0]
  const records=[],slots=[]
  function put(container,parent,w,h,gap=0){
    records.push({id:records.length+1,parent,width:w,height:h,container,padding,
      align:0,justify:0,gap,intrinsicWidth:0,intrinsicHeight:0})
    return records.length-1
  }
  const root=put(2,-1,width,height,DY-CH)
  let row
  for(let i=0;i<count;i++){
    if(i%cols===0)row=put(1,root,width,CH,DX-CW)
    slots.push(put(0,row,CW,CH))
  }
  const bytes=layoutPacket(records,width,height)
  new Uint8Array(core.memory.buffer,core.pui_input(),bytes.length).set(bytes)
  const status=core.pui_layout(bytes.length)
  if(status)throw Error('PUI1 layout failed '+status)
  const boxes=new Float32Array(core.memory.buffer,core.pui_output(),records.length*4)
  const cards=slots.map((slot,id)=>{
    const kind=id===center?6:(Math.floor(id/cols)*3+id%cols+Math.floor(id/7))%6
    const title=id===center?special:labels[kind]+' '+String(id).padStart(4,'0')
    const x=boxes[4*slot]+DX/2,y=boxes[4*slot+1]+DY/2
    if(!Number.isFinite(x+y)||boxes[4*slot+2]!==CW||boxes[4*slot+3]!==CH)throw Error('Missing card '+id)
    return {id,x,y,kind,title}
  })
  const edges=[{from:center-2*cols-1,to:center},{from:center+2*cols-1,to:center},{from:center,to:center+1-cols}]
  return {count,cols,rows,center,width,height,layoutNodes:records.length,cards,edges,top:[]}
}

export function camera(board,all){
  const mid=board.cards[board.center]
  const scale=all?Math.min((W-28)/board.width,(H-28)/board.height):1
  return {x:W/2-scale*(all?board.width/2:mid.x),y:H/2-scale*(all?board.height/2:mid.y),scale}
}

export const toWorld=(v,x,y)=>[(x-v.x)/v.scale,(y-v.y)/v.scale]
export const toScreen=(v,p)=>[v.x+p.x*v.scale,v.y+p.y*v.scale]

export function visible(board,v,moving){
  // The same culling and stacking order are supplied to both renderers.
  const x0=-v.x/v.scale-CW/2,y0=-v.y/v.scale-CH/2
  const x1=(W-v.x)/v.scale+CW/2,y1=(H-v.y)/v.scale+CH/2
  const out=[]
  const top=new Set(board.top)
  const add=c=>{if(c.x>x0&&c.x<x1&&c.y>y0&&c.y<y1)out.push(c)}
  for(const c of board.cards)if(!top.has(c.id)&&moving?.id!==c.id)add(c)
  for(const id of board.top)if(moving?.id!==id)add(board.cards[id])
  if(moving)add(moving)
  return out
}

export function pick(list,x,y){
  return list.findLast(c=>Math.abs(c.x-x)<=CW/2&&Math.abs(c.y-y)<=CH/2)
}

// Four controls describe each cubic. Sample the identical polyline for
// both backends so that zoom, arrows and connection hits use the same path.
export function lines(board,v,moving,preview){
  const segments=[]
  const get=id=>moving?.id===id?moving:board.cards[id]
  const add=(x,y,u,t)=>segments.push([x,y,u,t])
  function curve([ax,ay],[bx,by],side,arrival){
    const arm=Math.max(10*v.scale,Math.min(130*v.scale,Math.abs(bx-ax)*.48))
    const cx=ax+arm*side,dx=bx+arm*arrival
    let x=ax,y=ay
    for(let i=1;i<=16;i++){
      const b=i/16,a=1-b
      const u=a*a*a*ax+3*a*a*b*cx+3*a*b*b*dx+b*b*b*bx
      const t=(a*a*a+3*a*a*b)*ay+(3*a*b*b+b*b*b)*by
      add(x,y,u,t);x=u;y=t
    }
    const k=Math.min(9*v.scale,10)
    add(x,y,x+arrival*k,y-k*.55)
    add(x,y,x+arrival*k,y+k*.55)
  }
  const port=(card,side)=>toScreen(v,{x:card.x+side*(CW/2-7),y:card.y})
  for(const edge of board.edges){
    const side=edge.side??1,arrival=edge.arrival??-1
    curve(port(get(edge.from),side),port(get(edge.to),arrival),side,arrival)
  }
  if(preview)curve(port(get(preview.id),preview.side),preview.point,preview.side,-preview.side)
  return segments
}

export function batchChanges(board){
  const edits=[]
  for(let id=board.center%10;id<board.count;id+=10){
    const c=board.cards[id],kind=(c.kind+2)%6
    edits.push({...c,kind,title:labels[kind]+' '+String(id).padStart(4,'0')})
  }
  return edits
}

export function commit(board,edits=[],extra={}){
  const cards=board.cards.slice()
  for(const c of edits)cards[c.id]=c
  return {...board,cards,...extra}
}

export function signature(board){
  let hash=2166136261
  const put=n=>{hash=Math.imul(hash^n,16777619)}
  for(const c of board.cards){
    put(c.id);put(Math.round(c.x*100));put(Math.round(c.y*100));put(c.kind)
    for(let i=0;i<c.title.length;i++)put(c.title.charCodeAt(i))
  }
  for(const n of JSON.stringify([board.top,board.edges]))put(n.charCodeAt(0))
  return (hash>>>0).toString(16).padStart(8,'0')
}

export function reactBoard(publish,onError){
  mount??=createRenderer()
  let previous=[],elements=[]
  const root=mount(children=>{
    const board=children[0]
    if(!board||board.children.length!==board.props.state.count)throw Error('React card count mismatch')
    const cards=board.children.map(n=>n.props.item)
    publish({...board.props.state,cards})
  },onError)
  return {
    render(state){
      // Reuse the exact React element for an unchanged card. Camera motions
      // update the retained scene directly without creating a React commit.
      elements=state.cards.map((item,i)=>item===previous[i]?elements[i]:h('nuo-card',{key:item.id,item}))
      previous=state.cards
      root.event(()=>root.render(h('nuo-board',{state},elements)))
    },
    dispose:root.dispose
  }
}
