import { useState } from 'react'
import { useViewport } from '@nuo/runtime'
import { Button, Column, Path, Row, Spacer, Stack, Text, TextArea, Window } from '@nuo/components'

const samples=[
  '清晨 06:45，潮水刚退。沿着海边的木栈道往北走，白鹭从礁石背后飞起。远处的灯塔还亮着，地图上把这里标作 North Point。\n\n“再等一会儿。”同行的朋友说。我们收起相机，看第一束光越过海平面。',
  '项目进度 75% · React 19.3.1\n\n“什么时候可以发布？”她问。我们把这句话写在《设计手册》封面上，然后试着缩窄栏宽，看看括号、句号和引号会落在哪里。',
  '周末散步 👨‍👩‍👧‍👦，去海边捡贝壳 🐚，再喝一杯 café。\n\n把长单词 Supercalifragilisticexpialidocious 放在窄栏里，看看断行时组合字符是否完整。'
]
const ink='#193F37',muted='#607872',teal='#13664F',line='#D6E3DC',light='#E4F2EA',white='#FFFFFF'
const small={fontSize:13,weight:600,color:muted}
const key={height:37,fontSize:14,weight:600,radius:8}
function Choices({names,selected,onPick,id}:{names:string[];selected:number;onPick:(i:number)=>void;id:string}) {
  return <Row gap={5} align="center" height={39}>
    {names.map((name,i)=><Button {...key} key={i} testId={id+i} flex={1} width={0}
      selected={i===selected} onPress={()=>onPick(i)}
      background={i===selected?teal:'#EEF3F0'} color={i===selected?white:ink}>{name}</Button>)}
  </Row>
}
export default function Typography(){
  const {width,height}=useViewport()
  const [index,setIndex]=useState(0)
  const [custom,setCustom]=useState('')
  const [narrow,setNarrow]=useState(0)
  const [align,setAlign]=useState(0)
  const [trim,setTrim]=useState(false)
  const compact=width<800
  const short=compact && height<738
  const pad=compact?14:30
  const total=Math.min(width-pad*2,1030)
  const pane=compact?total:total-300
  const edge=compact?16:28
  const inner=pane-2*edge
  const column=Math.round(inner*(narrow?.64:1))
  const gap=short?7:compact?12:20
  const font=compact?16:18, leading=compact?25:31
  const editHeight=short?60:compact?72:104
  const available=compact?height-(short?538:646)-(editHeight-40):height-390
  const max=trim?2:Math.max(3,Math.min(compact?7:10,Math.floor(available/leading)))
  const reset=()=>{setIndex(0);setCustom('');setNarrow(0);setAlign(0);setTrim(false)}
  const settings=<Column width={compact?total:280} padding={short?10:compact?14:20} gap={short?5:compact?8:13}
      align="stretch" background={white} radius={17} borderWidth={1} borderColor={line}>
    {!short && <Text {...small}>示例文本</Text>}
    <Choices id="sample" selected={custom?-1:index} names={['随笔','标点','Emoji']}
        onPick={i=>{setIndex(i);setCustom('')}}/>
    <TextArea height={editHeight} fontSize={14} maxLength={500} padding={[8,9]}
        testId="edit" label="自定义文本" placeholder="写下段落，按 Enter 换行" value={custom} onChangeText={setCustom}
        radius={8} background={white} borderColor={line} borderWidth={1} color={ink}/>
    {!short && <Text {...small}>栏宽</Text>}
    <Choices id="width" selected={narrow} names={['宽栏','窄栏']} onPick={setNarrow}/>
    {!short && <Text {...small}>对齐</Text>}
    <Choices id="align" selected={align} names={['左对齐','居中','两端']} onPick={setAlign}/>
    <Row height={38} align="center" gap={8}>
      <Text {...small}>最多显示两行</Text><Spacer/>
      <Button {...key} width={76} testId="trim" selected={trim} onPress={()=>setTrim(!trim)}
        background={trim?teal:light} color={trim?white:teal}>{trim?'已开启':'已关闭'}</Button>
    </Row>
  </Column>
  const preview=<Column width={pane} align="center" gap={compact?10:17} padding={edge}
      background={white} radius={17} borderWidth={1} borderColor={line}>
    <Row width={inner} align="center" gap={10}>
      <Stack width={9} height={9} radius={5} background="#E0864F"/>
      <Text {...small} testId="width-label">{column} px</Text>
      <Stack flex={1} height={1} background={line}/>
      <Text {...small}>{font} px 字号  /  {leading} px 行高</Text>
    </Row>
    <Column width={column} gap={compact?7:14} align="stretch">
      <Text testId="headline" weight={700} color={ink} fontSize={compact?21:28}>
        {custom?'你的段落':['退潮之后','标点与断行','一个字符'][index]}</Text>
      <Text wrap testId="passage" color="#25483F" fontSize={font} lineHeight={leading}
        textAlign={(['left','center','justify'] as const)[align]} maxLines={max} overflow="ellipsis">
        {custom||samples[index]}</Text>
      <Stack testId="rule" height={2} width={32} background="#DB9263"/>
    </Column>
  </Column>
  const probe=<Row width={pane} padding={[15,edge]} gap={compact?12:24} radius={15} background="#DCEEE4" align="center">
    <Stack width={101} height={83} background={white} align="center" justify="center" radius={8}>
      <Text testId="probe" width={81} wrap lineHeight={21} fontSize={16} weight={400} color={ink}>项目进度 75% · React 19.3.1</Text>
    </Stack>
    <Column width={0} flex={1} gap={7} align="stretch">
      <Text weight={700} color={teal} fontSize={15}>81 px 临界宽度</Text>
      <Text testId="explain" wrap fontSize={compact?12:14} lineHeight={compact?18:22} color="#375E50">
        {compact?'对照两端的断行位置。':'用同一句中英文混排文字，对照 Windows 与 Web 的断行位置。'}</Text>
    </Column>
  </Row>
  return <Window title="纸间 · 段落排版" background="#F1F5F1" align="center">
    <Row width={total} height={short?52:compact?62:86} align="center" gap={10}>
      <Stack width={34} height={34} radius={9} background={teal} align="center" justify="center">
        <Path width={24} height={24} d="M4 7V5H20V7 M12 5V19 M9 19H15" color={white} strokeWidth={2.2}/>
      </Stack>
      <Text fontSize={compact?20:24} weight={700} color={ink}>段落排版</Text>
      {!compact && <Text fontSize={14} color={muted}>纸间   /   Pretext JS</Text>}
      <Spacer/>
      <Button {...key} testId="reset" width={94} onPress={reset} background={white}
          borderWidth={1} borderColor={line} color={ink}>恢复默认</Button>
    </Row>
    {compact?<Column gap={gap}>{preview}{settings}{probe}</Column>:
      <Row width={total} gap={gap}><Column width={pane} gap={gap}>{preview}{probe}</Column>{settings}</Row>}
  </Window>
}
