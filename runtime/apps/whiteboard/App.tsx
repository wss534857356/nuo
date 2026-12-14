import { memo, useCallback, useState } from 'react'
import { Window, Column, Row, Stack, Text, Button, TextInput, Image, SceneView, Rect, Spacer } from '@paper/components'
import { useViewport } from '@paper/runtime'

const ink='#153F38', muted='#4B685E', line='#CEDAD1', green='#A4DAC4', orange='#FFB564'
const tools = {height:44, weight:600, fontSize:15, radius:10, iconSize:18}
const twin = 'M3 4H21V20H3Z M12 4V20'
const reset = 'M3 4V10H9 M4 9A8.5 8.5 0 1 1 5 17'

function Key({color,caption}: {color:string,caption:string}) {
  return <Row gap={6} align="center">
    <Stack width={13} height={13} radius={3} background={color}/>
    <Text fontSize={13} color={muted}>{caption}</Text>
  </Row>
}

const Board = memo(function Board({side,moved,toggle}: {side?:boolean;moved:boolean;toggle():void}) {
  const vertical = useViewport().width < 820
  const name = side?'副画布':'主画布'
  return <Column flex={1} width={vertical?undefined:0} height={vertical?0:undefined} align="stretch" padding={[0,12,12,12]}
      background="#FFFFFF" radius={16} borderWidth={1} borderColor={line}>
    <Row height={52} align="center" justify="space-between" padding={[0,8]}>
      <Text color={ink} fontSize={16} weight={600}>{name}</Text>
      <Text color={muted} fontSize={13}>80 × 40</Text>
    </Row>
    <SceneView testId={side?'side-board':'main-board'} label={name}
        flex={1} height={0} viewBox={[0,0,80,40]} grid showIds background="#FAFBF7">
      <Rect id={7} x={0} y={0} width={40} height={40} fill={green}/>
      <Rect id={9} x={moved?60:10} y={10} width={20} height={20}
        fill={orange} label="移动橙色方块" onPress={toggle}/>
    </SceneView>
  </Column>
})

export default function Whiteboard() {
  const {width,height}=useViewport()
  const narrow = width<650
  const [title,setTitle]=useState('第一页')
  const [dual,setDual]=useState(false)
  const [left,setLeft]=useState(false)
  const [right,setRight]=useState(false)
  const moveLeft=useCallback(()=>setLeft(v=>!v),[])
  const moveRight=useCallback(()=>setRight(v=>!v),[])
  const Controls=narrow?Column:Row
  const Boards=width<820?Column:Row
  return <Window title="纸间 · Paper" background="#F5F6F0" align="stretch">
    <Column height={height} padding={[0,narrow?15:34]} align="stretch">
      <Row height={narrow?66:84} gap={10} align="center">
        <Image src="mark.png" width={narrow?26:34} height={narrow?30:38}/>
        <Text fontSize={narrow?20:24} weight={700} color={ink}>纸间</Text>
        {width>=420 && <Text fontSize={12} weight={700} color={muted}>P A P E R</Text>}
        <Spacer/>
        <Key color={green} caption="底图 7"/>
        <Key color={orange} caption="方块 9"/>
      </Row>
      <Stack height={1} background={line}/>
      <Controls padding={[narrow?14:21,0]} gap={13} align="stretch">
        <Row flex={narrow?0:1} height={44} gap={14} align="center">
          <Text color={muted}>标题</Text>
          <Row flex={1} height={44} align="center" padding={[0,13]} background="#FFFFFF"
            borderWidth={1} borderColor="#BED1C6" radius={9}>
            <TextInput testId="title" label="标题" value={title} onChangeText={setTitle}
              maxLength={240} flex={1} width={0} height={38} color={ink} weight={600} fontSize={17}/>
          </Row>
        </Row>
        <Row gap={10} height={44}>
          <Button {...tools} width={narrow?0:106} flex={narrow?1:0} testId="toggle" color={ink} background="#FFFFFF"
              borderWidth={1} borderColor={line} icon={twin} onPress={()=>setDual(v=>!v)}>{dual?'单画布':'双画布'}</Button>
          <Button {...tools} width={narrow?0:100} flex={narrow?1:0} testId="reset" color="#FFFFFF" background="#164D44"
              icon={reset} onPress={()=>{setLeft(false);setRight(false)}}>复位</Button>
        </Row>
      </Controls>
      <Boards gap={14} height={0} flex={1} align="stretch">
        <Board moved={left} toggle={moveLeft}/>
        {dual && <Board side moved={right} toggle={moveRight}/>}
      </Boards>
      <Row height={56} justify="space-between" align="center">
        <Text fontSize={13} color={muted}>点击橙色方块移动，再点一次移回。</Text>
        {!narrow && <Text fontSize={13} color={muted}>Tab  选择　·　空格  移动</Text>}
      </Row>
    </Column>
  </Window>
}
