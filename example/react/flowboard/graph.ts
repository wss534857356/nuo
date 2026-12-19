import type { DragEvent } from '@nuo/components'

export const ids = ['a','b','c','d','e'] as const
export type Id = typeof ids[number]
export type Side = 'l'|'r'
type Point = {x:number; y:number}
type Position = {u:number; v:number}
export type Link = {from:Id; out:Side; to:Id; into:Side}
export type Graph = {positions:Record<Id,Position>; links:Link[]; order:readonly Id[]; titles?:Partial<Record<Id,string>>}
export type BoardSize = ReturnType<typeof size>
type Gesture = {id:Id; side?:Side; origin:Point; now:Point; size:BoardSize}
export type State = {graph:Graph; past:Graph[]; drag?:Gesture}
export const initial: Graph = {
  positions:{
    a:{u:.07,v:.21}, b:{u:.07,v:.79}, c:{u:.5,v:.5},
    d:{u:.93,v:.21}, e:{u:.93,v:.79},
  },
  links: [
    {from:'a',out:'r',to:'c',into:'l'},
    {from:'b',out:'r',to:'c',into:'l'},
    {from:'c',out:'r',to:'d',into:'l'},
  ],
  order: ids,
}

const clamp=(n:number,lo:number,hi:number)=>Math.min(Math.max(n,lo),hi)
export function size(width:number,height:number) {
  const top=width<600?62:74
  const vertical=width<540 || (width<740 && height>width*.82)
  const bottom=height-top
  const w=Math.round(vertical?Math.min(194,(width-50)/2):clamp(width*.197,122,226))
  const rowStep=vertical ? .43 : .58
  const maxHeight=Math.floor((rowStep*(bottom-110)-30)/(1+rowStep))
  const h=Math.min(Math.round(clamp(w*.43,62,94)), Math.max(50,maxHeight))
  const pad=vertical?16:26
  const rangeX=Math.max(1,width-w-pad*2)
  const rangeY=Math.max(1,bottom-h-24-86)
  const inset=vertical?clamp((rangeX-w-16)/(2*rangeX),.004,.21):.21
  return {width,height,top,vertical,w,h,pad,bottom,rangeX,rangeY,inset}
}

// Give the outer columns enough room for their labels in portrait mode.
// The inverse mapping keeps the pointer exactly over its original grab point.
function remap(t:number,from:number,to:number):number {
  if (t>.5) return 1-remap(1-t,from,to)
  if (t<=from) return t*to/from
  return to+(t-from)*(.5-to)/(.5-from)
}

// u follows the flow of the diagram, v is the cross axis. Transpose the
// diagram on narrow screens while keeping every connection and position.
export function locate(g:Graph,id:Id,s:BoardSize):Point {
  const {u,v}=g.positions[id]
  return {
    x:s.pad + (s.vertical?remap(v,.21,s.inset):u)*s.rangeX,
    y:24 + (s.vertical?u:v)*s.rangeY,
  }
}
export function port(g:Graph,id:Id,side:Side,s:BoardSize):Point {
  const {x,y}=locate(g,id,s)
  const end=side==='l'?0:1
  return {x:x+s.w*(s.vertical?.5:end),y:y+s.h*(s.vertical?end:.5)}
}

function canConnect(g:Graph,from:Id,to:Id){
  return from!==to && !g.links.some(e=>
    (e.from===from && e.to===to) || (e.from===to && e.to===from))
}

// Resolve by z-order. A valid drop can be anywhere on the target, including
// its small port hit area. Never drop through a self or duplicate target.
export function drop(g:Graph,d:Gesture):Link|null {
  if (!d.side) return null
  const {size:s,now}=d
  for (let i=g.order.length-1;i>=0;i--) {
    const id=g.order[i]
    const p=locate(g,id,s)
    let into:Side|undefined
    for (const side of ['l','r'] as const) {
      const q=port(g,id,side,s)
      if(Math.abs(q.x-now.x)<=18 && Math.abs(q.y-now.y)<=18) into=side
    }
    if (!into && (now.x<p.x || now.x>p.x+s.w || now.y<p.y || now.y>p.y+s.h)) continue
    if (!canConnect(g,d.id,id)) return null
    const start=port(g,d.id,d.side,s)
    const upstream=s.vertical?start.y<=p.y+s.h/2:start.x<=p.x+s.w/2
    return {from:d.id,out:d.side,to:id,into:into??(upstream?'l':'r')}
  }
  return null
}

export function moving(g:Graph,d:Gesture):Graph {
  if(d.side) return g
  const {now,origin,size:s,id}=d
  const dx=(now.x-origin.x)/s.rangeX, dy=(now.y-origin.y)/s.rangeY
  const pos=g.positions[id]
  const u=clamp(pos.u+(s.vertical?dy:dx),0,1)
  const v=s.vertical?remap(clamp(remap(pos.v,.21,s.inset)+dx,0,1),s.inset,.21):clamp(pos.v+dy,0,1)
  return {
    ...g, positions:{...g.positions,[id]:{u,v}},
    order:[...g.order.filter(n=>n!==id),id],
  }
}
export type Action =
  | {type:'cancel'|'reset'|'undo'}
  | {type:'rename';id:Id;value:string;original:string}
  | {type:'drag';id:Id;side?:Side;size:BoardSize;event:DragEvent}

const commit=(state:State,graph:Graph):State=>({graph,past:[...state.past.slice(-49),state.graph]})

export function reduce(state:State, action:Action):State {
  const {graph,past,drag}=state
  if(action.type==='reset') return graph===initial?{graph,past}:commit(state,initial)
  if(action.type==='undo') return past.length?{graph:past[past.length-1],past:past.slice(0,-1)}:{graph,past}
  if(action.type==='rename'){
    const value=action.value.replace(/[\r\n\t]+/g,' ').trim().slice(0,80).replace(/[\uD800-\uDBFF]$/,'')
    if(!value||!graph.order.includes(action.id)||value===(graph.titles?.[action.id]??action.original))return state
    return commit(state,{...graph,titles:{...graph.titles,[action.id]:value}})
  }
  if(action.type!=='drag') return drag?{graph,past}:state
  const {event,size:s,side,id}=action
  const p = {x:event.x,y:event.y-s.top}
  if(event.phase==='down') return {...state,drag:{id,side,size:s,origin:p,now:p}}
  if(!drag || drag.id!==id || drag.side!==side) return state
  if(event.phase==='cancel'||s.width!==drag.size.width||s.height!==drag.size.height) return {graph,past}
  const current={...drag,now:p}
  if(event.phase==='move') return {...state,drag:current}
  if(side) {
    const edge=drop(graph,current)
    return edge?commit(state,{...graph,links:[...graph.links,edge]}):{graph,past}
  }
  if(Math.hypot(p.x-drag.origin.x,p.y-drag.origin.y)<2) return {graph,past}
  return commit(state,moving(graph,current))
}

// Route in flow coordinates, then rotate for the phone layout. Endpoint
// offsets leave room for both the arrow and its circular socket.
export function curve(start:Point,out:Side,end:Point,into:Side|undefined,s:BoardSize) {
  const uv=(p:Point)=>s.vertical?[p.y,p.x]:[p.x,p.y]
  const [a,b]=uv(start), [c,d]=uv(end)
  const direction=out==='r'?1:-1, arrival=into?(into==='l'?1:-1):direction
  const x0=a+direction*6, x1=c-arrival*(into?10:0)
  const n=(v:number)=>+v.toFixed(2)
  const point=(x:number,y:number)=>s.vertical?n(y)+' '+n(x):n(x)+' '+n(y)
  const gap=(x1-x0)*direction
  const arm=clamp(Math.abs(x1-x0)*.48,26,170)
  let line='M'+point(x0,b)
  if(gap<14 && arrival===direction && into) {
    const half=(s.vertical?s.w:s.h)/2
    const between=Math.abs(d-b)>2*half+30
    const middle=between?(d+b)/2:Math.min(b,d)-half-16
    const span=s.vertical?s.bottom:s.width
    const pivot0=clamp(x0+direction*28,6,span-6)
    const pivot1=clamp(x1-arrival*28,6,span-6)
    line+=' C'+point(pivot0,b)+' '+point(pivot0,middle)+' '+point(x0,middle)
    line+=' L'+point(x1,middle)+' C'+point(pivot1,middle)+' '+point(pivot1,d)+' '+point(x1,d)
  } else {
    const span=s.vertical?s.bottom:s.width
    const handle=direction!==arrival?Math.max(arm,Math.abs(b-d)*.4):arm
    const u=clamp(x0+direction*handle,5,span-5)
    const v=clamp(x1-arrival*handle,5,span-5)
    line+=' C'+point(u,b)+' '+point(v,d)+' '+point(x1,d)
  }
  if(into) line+=' M'+point(x1-arrival*7,d-5)+' L'+point(x1,d)+' L'+point(x1-arrival*7,d+5)
  return line
}
