import { useEffect, useLayoutEffect, useReducer, type Dispatch } from 'react'
import { useViewport } from '@nuo/runtime'
import { Window, Row, Stack, Button, Text, Image, Spacer, Path, DragArea } from '@nuo/components'
import { initial, size, locate, port, curve, reduce, drop, moving,
  type Action, type Graph, type Id, type BoardSize, type State } from './graph.ts'

const ink='#193C37', grey='#55736E', teal='#12816B'
const cards = {
  a:{name:'灵感收集',paper:'#FFF3CF',edge:'#E8C475',ink:'#9B6016',tile:'#FFE09B',
    icon:'M9 18V16 C9 14 5 13 5 9 C5 0 19 0 19 9 C19 13 15 14 15 16 V18 Z M10 21H14 M12 17V11 M9 9L12 12L15 9'},
  b:{name:'用户调研',paper:'#F1EAFE',edge:'#C5ADEE',ink:'#7753B2',tile:'#E4D5FF',
    icon:'M12 7C12 12 4 12 4 7C4 2 12 2 12 7 M2 20V18C2 12 14 12 14 18V20 M16 4C20 5 20 11 16 11 M17 14C21 15 22 17 22 20'},
  c:{name:'产品方案',paper:'#164E45',edge:'#103D36',ink:'#D0F8E0',tile:'#307165',
    icon:'M12 2L22 7L12 12L2 7Z M2 12L12 17L22 12 M2 17L12 22L22 17'},
  d:{name:'原型设计',paper:'#E4F1FF',edge:'#9ABFE6',ink:'#356EA7',tile:'#C9E3FF',
    icon:'M4 4H20Q22 4 22 6V18Q22 20 20 20H4Q2 20 2 18V6Q2 4 4 4Z M2 9H22 M9 9V20'},
  e:{name:'测试反馈',paper:'#FFEAE1',edge:'#EDB29B',ink:'#B35439',tile:'#FFD1BC',
    icon:'M6 3H18Q21 3 21 6V15Q21 18 18 18H11L6 22V18Q3 18 3 15V6Q3 3 6 3Z M8 10L11 13L16 8'},
}
const undoIcon='M9 5L3 11L9 17 M4 11H14C19 11 21 14 21 19'
const resetIcon='M3 4V10H9M4 9A8.5 8.5 0 1 1 5 17'

function Card({id,graph,s,dispatch,selected,target}:{
  id:Id;graph:Graph;s:BoardSize;dispatch:Dispatch<Action>;selected:boolean;target:boolean
}) {
  const {x,y}=locate(graph,id,s)
  const {w,h}=s, data=cards[id], lit=selected||target
  const title=graph.titles?.[id]??data.name
  const tile=Math.min(44,Math.round(h*.5))
  const radius=Math.round(h*.21)
  const font=Math.min(21,Math.max(14,Math.round(w*.098)))
  return <Stack dragLayer={id} absolute left={x} top={y} width={w} height={h}>
    {lit && <Stack absolute left={-5} top={-5} width={w+10} height={h+10} radius={radius+5}
          borderWidth={2} borderColor={teal}/>}
    <Row width={w} height={h} align="center" justify="center" gap={Math.max(7,Math.round(w*.06))}
        radius={radius} borderWidth={1.5} borderColor={lit?teal:data.edge} background={data.paper}
        shadow={lit?'#133D352C':'#133D3514'} shadowY={lit?7:4}>
      <Stack width={tile} height={tile} align="center" justify="center" radius={tile*.31} background={data.tile}>
        <Path width={24} height={24} d={data.icon} strokeWidth={1.9} color={data.ink}/>
      </Stack>
      <Text fontSize={font} maxWidth={graph.titles?.[id]?w-tile-Math.round(w*.06)-34:undefined}
          weight={700} color={id==='c'?'#FFFFFF':ink}>{title}</Text>
    </Row>
    <DragArea testId={'card-'+id} label={'移动'+title} cursor="grab" width={w} height={h}
      editText={title} onChangeText={value=>dispatch({type:'rename',id,value,original:data.name})}
      preview={{layer:id,minLeft:s.pad,maxLeft:s.pad+s.rangeX,minTop:24,maxTop:24+s.rangeY,
        routing:{vertical:s.vertical,span:s.vertical?s.bottom:s.width,half:(s.vertical?w:h)/2}}}
      onDrag={event=>dispatch({type:'drag',id,size:s,event})}/>
    {(['l','r'] as const).map(side=>{
      const {x:cx,y:cy}=port(graph,id,side,s)
      const diameter=lit?17:14
      return <Stack key={side} absolute left={cx-x-17} top={cy-y-17} width={34} height={34}
                    align="center" justify="center">
        <Stack width={diameter} height={diameter} radius={diameter/2}
          borderWidth={2} borderColor={lit?teal:grey} background="#FFFFFF" align="center" justify="center">
          <Stack width={lit?7:4} height={lit?7:4} radius={4} background={lit?teal:grey}/>
        </Stack>
        <DragArea width={34} height={34} cursor="crosshair" label={title+'连接点'}
            testId={'port-'+id+'-'+side} onDrag={event=>dispatch({type:'drag',id,side,size:s,event})}/>
      </Stack>
    })}
  </Stack>
}

// Remounting a GPU surface must not discard user changes. The overview and
// close-up use different grids, so rebase each position on the new grid.
type Session = {base?:Graph;state?:State}
function restore(session?:Session):State {
  if(!session?.state||!session.base)return {graph:initial,past:[]}
  const base=session.base
  function rebase(g:Graph):Graph {
    if(g===base)return initial
    const positions={...initial.positions}
    for(const id of g.order){
      const old=base.positions[id],next=initial.positions[id],p=g.positions[id]
      positions[id]={u:Math.min(1,Math.max(0,next.u+(p.u-old.u))),v:Math.min(1,Math.max(0,next.v+(p.v-old.v)))}
    }
    return {...g,positions}
  }
  return {graph:rebase(session.state.graph),past:session.state.past.map(rebase)}
}

export default function Flowboard({session}:{session?:Session}={}) {
  const {width,height}=useViewport()
  const s=size(width,height)
  const [state,dispatch]=useReducer(reduce,session,restore)
  useLayoutEffect(()=>{
    if(session&&!state.drag){session.base=initial;session.state=state}
  },[session,state])
  useEffect(()=>{dispatch({type:'cancel'})},[width,height])
  const drag=state.drag
  const graph=drag?moving(state.graph,drag):state.graph
  const matched=drag?.side?drop(graph,drag):null
  const compact=width<600, tiny=width<390
  const caption=drag?.side ? (matched?'松开，连接到「'+(graph.titles?.[matched.to]??cards[matched.to].name)+'」':'拖到另一张卡片上松开，空白处取消')
    : session?'双击卡片改名，拖动卡片移动，从圆点拉线连接'
    : compact?'拖动卡片移动 · 从圆点拖到另一张卡片连线':'拖动卡片移动位置，按住圆点拖到另一张卡片即可连线'
  const hintW=Math.min(width-28,compact?342:456)
  const command={width:tiny?40:compact?74:92,height:40,radius:10,fontSize:14,weight:600,iconSize:18}
  return <Window title="纸间 · 流程白板" background="#FFFFFF"
      onKey={key=>{if(key==='Escape')dispatch({type:'cancel'})}}>
    <Row height={s.top-1} align="center" gap={compact?9:13} padding={[0,compact?15:30]}>
      <Image width={compact?25:31} height={compact?29:35} src="mark.png"/>
      <Text fontSize={compact?19:22} color={ink} weight={700}>纸间</Text>
      <Stack width={1} height={21} background="#D9E3DF"/>
      <Text fontSize={compact?14:16} color={grey} weight={600}>流程白板</Text>
      <Spacer/>
      <Button {...command} testId="undo" label="撤销" icon={undoIcon} color={ink}
          disabled={!state.past.length} opacity={state.past.length?1:.43}
          background="#FFFFFF" borderColor="#BFCEC9" borderWidth={1}
          onPress={()=>dispatch({type:'undo'})}>{tiny?'':'撤销'}</Button>
      <Button {...command} testId="reset" label="复位" icon={resetIcon} color="#FFFFFF" background="#164E45"
          onPress={()=>dispatch({type:'reset'})}>{tiny?'':'复位'}</Button>
    </Row>
    <Stack height={1} background="#D9E3DF"/>
    <Stack grid background="#F8FAF8" height={0} flex={1} testId="canvas">
      {graph.links.map(e=>{
        const from={...port(graph,e.from,e.out,s),layer:e.from,side:e.out}
        const to={...port(graph,e.to,e.into,s),layer:e.to,side:e.into}
        return <Path key={e.from+e.to} testId={'edge-'+e.from+'-'+e.to}
          width={width} height={s.bottom} color="#557671" strokeWidth={2.5}
          connection={{from,to}} d={curve(from,e.out,to,e.into,s)}/>
      })}
      {drag?.side && <Path testId="preview" width={width} height={s.bottom} color={teal} strokeWidth={3}
        d={curve(port(graph,drag.id,drag.side,s),drag.side,matched?port(graph,matched.to,matched.into,s):{
          x:Math.max(0,Math.min(width,drag.now.x)), y:Math.max(0,Math.min(s.bottom,drag.now.y))
        },matched?.into,s)}/>}
      {graph.order.map(id=><Card key={id} id={id} graph={graph} s={s} dispatch={dispatch}
        selected={id===drag?.id} target={id===matched?.to}/>)}
      <Row absolute left={(width-hintW)/2} top={s.bottom-62} width={hintW} height={40} radius={20}
        background="#FFFFFF" borderWidth={1} borderColor={drag?.side?teal:'#D9E3DF'}
        shadow="#133D350D" shadowY={2} align="center" justify="center" gap={8}>
        {!compact && <Path width={20} height={20} color={drag?.side?teal:grey} strokeWidth={1.7}
          d="M3 2L4 16L8 12L12 18L15 16L11 10L18 9Z"/>}
        <Text testId="hint" live fontSize={tiny?12:compact?13:14} color={drag?.side?teal:grey}
              textAlign="center">{caption}</Text>
      </Row>
    </Stack>
  </Window>
}
