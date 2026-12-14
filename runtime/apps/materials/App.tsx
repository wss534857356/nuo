import { useMemo, useState } from 'react'
import {
  Window, Row, Column, Stack, Spacer, Text, Button, Path, DragArea,
  SceneView, Rect, BackdropFilter, defineStyle, blur, saturate, spring,
} from '@nuo/components'
import { useViewport } from '@nuo/runtime'
import { landscape, sun, panel, view, type Run } from './landscape.ts'
import sheet from './panel.nuo.css'

const ink='#20253B', muted='#65677B', accent='#4E4DA2', line='#E0E0EB'
const modes=['画布内','控件层','只染色','原图']
const notes=[
  '背景、玻璃和白色字标依次绘入同一张画布。',
  '玻璃位于两张画布之间，由宿主合成。',
  '只叠加同色半透明底板，观察山脊的轮廓。',
  '移除玻璃，保留原始画面和字标。',
]
const levels=[4,8,12,20]
const keyStyle = defineStyle({height:40, radius:11, fontSize:14, weight:600})
const arrow = 'M5 12H19M11 5L4 12L11 19'
const layers = 'M2 7L12 2L22 7L12 12ZM2 12L12 17L22 12M2 17L12 22L22 17'
const reset = 'M4 10A8 8 0 1 1 6 18M4 4V10H10'
const square = (r:Run)=><Rect key={r.id} {...r}/>
function Options({items,value,change,id,disabled=false}:{
  items:string[]; value:number; change:(i:number)=>void; id:string; disabled?:boolean
}){
  return <Row gap={6} height={40}>
    {items.map((item,i)=><Button key={i} testId={id+i}
      style={[sheet.chip,value===i&&sheet.selected]} flex={1} width={0}
      disabled={disabled} selected={value===i} opacity={disabled ? .46 : 1}
      onPress={()=>change(i)}>{item}</Button>)}
  </Row>
}
export default function Materials(){
  const {width}=useViewport()
  const narrow=width<890, tiny=width<430
  const band=Math.min(1228,width-(tiny?40:narrow?46:72))
  const gap=narrow?16:24
  const w=Math.min(narrow?760:870,narrow?band:band-334-gap)
  const h=w*view[3]/view[2], scale=w/view[2]
  const [mode,select]=useState(0)
  const [level,setLevel]=useState(2)
  const [night,setNight]=useState(false)
  const [center,setCenter]=useState(388)
  const [raised,setRaised]=useState(false)
  const [elastic,setElastic]=useState(true)
  function restore(){
    select(0);setLevel(2);setNight(false);setCenter(388);setRaised(false);setElastic(true)
  }
  const artwork=useMemo(()=>{
    const {sky,front,mark}=landscape(night)
    return {sky:sky.map(square),front:front.map(square),mark:mark.map(square)}
  },[night])
  const light=useMemo(()=>sun(center,night).map(square),[center,night])
  const sigma=mode===2?0:levels[level]
  const filters=sigma===12 ? sheet.filter.backdrop : [blur({sigma}),saturate(mode===2?1:1.18)]
  const Panel=narrow?Column:Row
  const offset=(width-w)/2-(narrow?0:(334+gap)/2)
  const lift=Math.min(100,h*.31)
  const board=<Column width={w} gap={14} align="stretch">
    <Stack width={w} height={h}>
      <SceneView key={mode===1?'split':'canvas'} testId="art" width={w} height={h} viewBox={view} pixelated radius={20}>
        {artwork.sky}{light}{artwork.front}
        {(mode===0 || mode===2) && <BackdropFilter {...panel} style={sheet.filter} backdrop={filters}/>}
        {mode!==1 && artwork.mark}
      </SceneView>
      {mode===1 && <Stack testId="glass" absolute left={panel.x*scale} top={panel.y*scale}
        width={panel.width*scale} height={panel.height*scale} radius={panel.radius*scale}
        style={sheet.filter} backdrop={[blur({sigma:sigma*scale}),saturate(1.18)]}/>}
      {mode===1 && <SceneView testId="mark" width={w} height={h} viewBox={view} pixelated>{artwork.mark}</SceneView>}
      <DragArea width={w} height={h} cursor="grab" label="水平拖动日月" testId="sun"
        onDrag={e=>{if(e.phase!=='cancel')setCenter(Math.max(72,Math.min(568,Math.round((e.x-offset)/scale))))}}/>
    </Stack>
    <Row testId="tools" gap={tiny?4:10} padding={[0,tiny?7:12]}
      style={[sheet.tools, raised && sheet.floating, {translateY:raised?-lift:0}]}
      motion={elastic ? {translateY:spring({stiffness:340,dampingRatio:.70})} : undefined}>
      <Button testId="left" label="向左移动" {...keyStyle} width={40} background="#F4F3F9" color={ink}
        icon={arrow} onPress={()=>setCenter(c=>Math.max(72,c-56))}/>
      <Button testId="right" label="向右移动" {...keyStyle} width={40} background="#F4F3F9" color={ink}
        icon="M5 12H19M13 5L20 12L13 19" onPress={()=>setCenter(c=>Math.min(568,c+56))}/>
      <Text color={muted} fontSize={tiny?12:14} textAlign="center" width={0} flex={1}>
        {w<410?'拖动日月':night?'拖动画面中的月亮':'拖动画面中的太阳'}
      </Text>
      <Button testId="lift" {...keyStyle} width={tiny?86:112} color={accent} background="#EFEFFB"
        onPress={()=>setRaised(v=>!v)}>{raised?'放回工具条':'上移工具条'}</Button>
    </Row>
  </Column>
  const controls=<Column width={narrow?w:334} align="stretch" background="#FFFFFF" radius={20}
        borderWidth={1} borderColor={line} padding={tiny?14:20} gap={14}>
    <Text weight={700} fontSize={16} color={ink}>合成方式</Text>
    <Options id="mode" items={modes} value={mode} change={select}/>
    <Text testId="detail" wrap lineHeight={21} height={42} color={muted} fontSize={13}>{notes[mode]}</Text>
    <Stack height={1} background={line}/>
    <Row height={22} align="center">
      <Text weight={700} fontSize={15} color={ink}>模糊强度</Text><Spacer/>
      <Text testId="amount" width={94} color={accent} fontSize={14} weight={600} textAlign="right">
        {mode>=2?'已关闭':'σ  '+levels[level]}
      </Text>
    </Row>
    <Options id="sigma" items={['4','8','12','20']} value={level} change={setLevel} disabled={mode>=2}/>
    <Text weight={700} fontSize={15} color={ink}>光线</Text>
    <Options id="light" items={['落日','月色']} value={Number(night)} change={i=>setNight(!!i)}/>
    <Text weight={700} fontSize={15} color={ink}>工具条动效</Text>
    <Options id="motion" items={['弹簧','缓出']} value={elastic?0:1} change={i=>setElastic(!i)}/>
  </Column>
  return <Window title="浮光 · Nuo 材质实验室" background="#F7F7FB" align="center" scrollable>
    <Row height={tiny?74:96} width={narrow?w:band} align="center" gap={10}>
      <Stack width={38} height={38} radius={12} background={accent} align="center" justify="center">
        <Path d={layers} width={24} height={24} color="#FFFFFF" strokeWidth={1.8}/>
      </Stack>
      <Text fontSize={tiny?20:24} weight={700} color={ink}>浮光</Text>
      <Text fontSize={tiny?12:15} color={muted}>{tiny?'Nuo':'Nuo  /  材质实验室'}</Text>
      <Spacer/>
      <Button {...keyStyle} testId="reset" background="#FFFFFF" borderColor={line} borderWidth={1} color={ink}
        icon={reset} width={84} iconSize={16} onPress={restore}>重置</Button>
    </Row>
    <Panel align="center" gap={gap}>{board}{controls}</Panel>
    <Stack height={24}/>
  </Window>
}
