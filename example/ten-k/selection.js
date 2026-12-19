import {W,H,CW,CH} from '../../benchmarks/flowboard/ten-k/model.js'

// Use logical viewport pixels and keep pointer events on the canvas.
export function makeSelection(stage){
  function svg(tag,attributes,parent){
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag)
    for(const [key,value] of Object.entries(attributes))node.setAttribute(key,value)
    parent.append(node)
    return node
  }
  const unit=W/1140
  const layer=svg('svg',{viewBox:'0 0 '+W+' '+H,preserveAspectRatio:'none','aria-hidden':'true'},stage)
  layer.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:1;pointer-events:none;display:none'
  const box=svg('rect',{rx:6*unit,fill:'#10B899',stroke:'#008675','stroke-width':1.7*unit},layer)
  const outlines=svg('path',{fill:'none',stroke:'#069784','stroke-width':1.5*unit},layer)
  const corners=svg('g',{fill:'white',stroke:'#008675','stroke-width':1.8*unit},layer)
  const handles=Array.from({length:4},()=>svg('circle',{r:3.8*unit},corners))
  let selected=new Map(),marquee=null,lift=null

  function begin([x,y]){
    marquee={x,y,left:x,right:x,top:y,bottom:y,previous:selected}
    selected=new Map()
  }
  function update([x,y],list,v){
    if(!marquee)return
    const m=marquee
    m.left=Math.min(m.x,x)
    m.right=Math.max(m.x,x)
    m.top=Math.min(m.y,y)
    m.bottom=Math.max(m.y,y)
    selected.clear()
    for(const card of list){
      const cx=v.x+card.x*v.scale,cy=v.y+card.y*v.scale
      if(cx>=m.left&&cx<=m.right&&cy>=m.top&&cy<=m.bottom)selected.set(card.id,card)
    }
  }
  function startDrag(board){
    // Preserve the existing layer order inside the lifted group.
    const prior=new Set(board.top)
    const top=board.top.filter(id=>!selected.has(id))
    for(const id of selected.keys())if(!prior.has(id))top.push(id)
    for(const id of board.top)if(selected.has(id))top.push(id)
    lift={board,top,current:board}
  }
  function drag(dx,dy,v){
    // Always measure from pointer-down. Only the selected cards are cloned.
    const {board,top}=lift
    const cards=board.cards.slice()
    for(const id of selected.keys()){
      const c=board.cards[id]
      cards[id]={...c,x:c.x+dx/v.scale,y:c.y+dy/v.scale}
    }
    lift.current=dx||dy?{...board,cards,top}:board
    return lift.current
  }
  function finish(){
    const board=lift.current
    for(const id of selected.keys())selected.set(id,board.cards[id])
    lift=null
    return board
  }
  function cancel(){
    if(marquee)selected=marquee.previous
    const board=lift?.board
    marquee=lift=null
    return board
  }
  function clear(){
    marquee=lift=null
    selected.clear()
    layer.style.display='none'
  }
  function paint(list,v){
    if(!marquee&&!selected.size){
      layer.style.display='none'
      return
    }
    if(layer.parentNode!==stage)stage.append(layer)
    layer.style.display='block'
    if(!lift)for(const c of list)if(selected.has(c.id))selected.set(c.id,c)
    let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity
    const s=v.scale,pad=1.6*unit,margin=5*unit
    const w=(CW/2-7)*s+pad,h=(CH/2-3)*s+pad,r=18*s+pad
    let path=''
    for(const [id,original] of selected){
      const c=lift?lift.current.cards[id]:original
      const x=v.x+c.x*s,y=v.y+(c.y-2)*s
      left=Math.min(left,x-w-margin)
      right=Math.max(right,x+w+margin)
      top=Math.min(top,y-h-margin)
      bottom=Math.max(bottom,y+h+margin)
      // A single SVG path for individual outlines. Omit these at very low
      // magnification where a stroke would cover most of each tiny card.
      if(s<.14*unit)continue
      const u=2*(w-r),t=2*(h-r)
      path+='M'+(x-w+r)+' '+(y-h)+'h'+u+'q'+r+' 0 '+r+' '+r+'v'+t+'q0 '+r+' -'+r+' '+r+
        'h-'+u+'q-'+r+' 0 -'+r+' -'+r+'v-'+t+'q0 -'+r+' '+r+' -'+r+'Z'
    }
    if(marquee)({left,right,top,bottom}=marquee)
    outlines.setAttribute('d',path)
    box.setAttribute('x',left)
    box.setAttribute('y',top)
    box.setAttribute('width',right-left)
    box.setAttribute('height',bottom-top)
    box.setAttribute('fill-opacity',marquee ? .14 : lift ? .085 : .04)
    corners.style.display=marquee?'none':''
    handles.forEach((node,i)=>{
      node.setAttribute('cx',i&1?right:left)
      node.setAttribute('cy',i&2?bottom:top)
    })
  }
  return {begin,update,end(){marquee=null},has:id=>selected.has(id),ids:()=>[...selected.keys()],
    clear,startDrag,drag,finish,cancel,paint}
}
