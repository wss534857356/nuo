import { memo, useEffect, useState, useSyncExternalStore } from 'react'
import { Window, Row, Column, Stack, Spacer, Text, TextInput, Button, Image, SceneView } from '@paper/components'
import { useServices, useViewport } from '@paper/runtime'
import { createClock, names, type View, type Mode, type Clock } from './clock.ts'
import { Mascot, poseOf } from './Mascot.tsx'

const ink='#402C28', muted='#7B5643', red='#E84E35', green='#39815D', blue='#367784'
const paper='#FFFAF0', cream='#FFFDF3DD', edge='#E7D4B7'
const modes: Mode[]=['focus','short','long']
const icons = {
  sound:'M3 9H7L12 5V19L7 15H3Z M15.6 9A4.5 4.5 0 0 1 15.6 15M18.4 6A8.5 8.5 0 0 1 18.4 18',
  muted:'M3 9H7L12 5V19L7 15H3Z M16.4 9.5L21.4 14.5M21.4 9.5L16.4 14.5',
  settings:'M9 4L10 2H14L15 4 17 5 19.3 4.5 21 8 19.7 10V14L21 16 19.3 19.5 17 19 15 20 14 22H10L9 20 7 19 4.7 19.5 3 16 4.3 14V10L3 8 4.7 4.5 7 5Z M8.5 12A3.5 3.5 0 1 0 15.5 12A3.5 3.5 0 1 0 8.5 12Z',
  play:'M6 4.5Q6 1.8 8.3 3.2L20.5 10.5Q22.8 12 20.5 13.5L8.3 20.8Q6 22.2 6 19.5Z',
  pause:'M5 4H10V20H5Z M14 4H19V20H14Z',
  reset:'M3.5 4.3V9.7H8.9M4 9A8.5 8.5 0 1 1 4.6 16.2',
  skip:'M5 5.2L15.1 12 5 18.8Z M19 5V19',
  close:'M6 6L18 18 M6 18L18 6'
}
const light = {background:cream,borderWidth:1,borderColor:edge,color:'#654333'}
const center = {textAlign:'center',color:ink} as const
const pill = {radius:40,fontSize:16,weight:700,height:45,color:'#FFFFFF',shadowY:3}
type Panel = 'stats'|'settings'
type Send = Clock['send']

const Landscape = memo(function Landscape({pose}:{pose:ReturnType<typeof poseOf>}) {
  const {width:w,height:h}=useViewport()
  const span=Math.max(w,Math.min(w*2,h*1.2))
  const land=Math.min(span*180/640,h*.40)
  const size=Math.round(Math.max(60,Math.min(land*.32,126)))
  const cloud = Math.max(90,Math.min(w*.11,190))
  return <>
    <Image src="cloud.png" pixelated absolute width={cloud} height={cloud*.28} left={w*.08} top={h*.31} opacity={w<650?.36:.87}/>
    <Image src="cloud.png" pixelated absolute width={cloud*.9} height={cloud*.25} left={w*.90-cloud} top={h*.21} opacity={w<650?.36:.87}/>
    {w>700 && <Image src="birds.png" pixelated absolute width={62} height={25} left={w*.77} top={h*.34} opacity={.77}/>}
    <Image testId="landscape" src="meadow.png" pixelated absolute width={span} height={land}
      left={(w-span)/2} top={h-land}/>
    <SceneView absolute left={w*.5-span*.1-size*.5} top={h-land*.16-size} width={size} height={size}
      testId="mascot" pixelated viewBox={[0,0,40,40]}>
      <Mascot pose={pose}/>
    </SceneView>
  </>
})

function Toolbar({view:v,send,open}:{view:View;send:Send;open:(p:Panel)=>void}) {
  const {width:w,height:h}=useViewport()
  const small=w<610
  const diameter=small?36:44
  const control={...light,width:diameter,height:diameter,radius:diameter/2,iconSize:small?18:21}
  return <Row absolute width={w} height={diameter} top={small?18:Math.max(16,Math.min(36,h*.032))}
      padding={[0,small?13:Math.min(64,w*.038)]} align="center" gap={small?6:11}>
    <Image src="tomato.png" pixelated width={small?27:36} height={small?27:36}/>
    <Text fontSize={small?18:24} color={ink} weight={700}>番茄时光</Text>
    <Spacer/>
    <Button {...control} testId="today" src="tomato.png" pixelated width={w<360?68:small?98:119}
        label="查看今日专注" fontSize={small?13:15} weight={600} onPress={()=>open('stats')}>
      {(w<360?'':'今日 ')+v.completed+' 个'}
    </Button>
    <Button {...control} testId="mute" label={v.muted?'开启提示音':'关闭提示音'}
      icon={v.muted?icons.muted:icons.sound} onPress={()=>send({type:'mute'})}/>
    <Button {...control} testId="settings" label="计时设置" icon={icons.settings} onPress={()=>open('settings')}/>
  </Row>
}

function Rounds({view:v,u,send}:{view:View;u:number;send:Send}) {
  const done=v.status==='finished'
  return <>
    <Row gap={14*u} align="center" height={28*u}>
      <Row gap={5*u}>
        {[1,2,3,4].map(n=><Image key={n} src="tomato.png" pixelated width={24*u} height={24*u}
          opacity={n<=v.cycle?1:.35}/>)}
      </Row>
      <Stack width={1} height={15*u} background="#B7897066"/>
      <Text color={muted} weight={600} fontSize={16*u}>第 {v.round} / 4 轮</Text>
    </Row>
    <Stack height={11*u}/>
    {done ? <Row height={48*u} radius={24*u} padding={[0,5*u,0,15*u]} align="center"
        gap={10*u} background={paper} borderColor={edge} borderWidth={1}>
      <Text live fontSize={15*u} weight={600} color={ink}>{names[v.mode]}完成 · 接下来{v.next}</Text>
      <Button testId="ack" width={74*u} height={36*u} radius={18*u} fontSize={14*u}
          color="#FFFFFF" background={red} onPress={()=>send({type:'ack'})}>知道了</Button>
    </Row> : v.status!=='idle' && <Text {...center} color={muted} background="#FFF7E4DD" radius={18*u}
        testId="eta" width={159*u} height={34*u} fontSize={15*u}>
      {v.status==='running'?'预计 '+v.end+' 结束':'计时已暂停'}
    </Text>}
  </>
}

function Minutes({mode,value,edit}:{mode:Mode;value:string;edit:(s:string)=>void}) {
  const nudge=(delta:number)=>edit(String(Math.min(mode==='focus'?120:60,Math.max(1,(Number(value)||0)+delta))))
  const stepper={width:34,height:34,radius:17,background:'#F5E8D2',color:ink,fontSize:19}
  return <Row height={52} align="center" gap={8}>
    <Text flex={1} width={0} height={32} fontSize={15} weight={600} color={ink}>{names[mode]}（分）</Text>
    <Button {...stepper} label={'减少'+names[mode]+'时长'} onPress={()=>nudge(-1)}>−</Button>
    <TextInput label={names[mode]+'分钟'} testId={'minutes-'+mode} numeric maxLength={3} width={65} height={40}
       {...center} weight={600} background="#FFFFFF" radius={9} borderWidth={1} borderColor={edge}
       value={value} onChangeText={edit}/>
    <Button {...stepper} label={'增加'+names[mode]+'时长'} onPress={()=>nudge(1)}>+</Button>
  </Row>
}

export default function Pomodoro() {
  const services = useServices()
  const [clock] = useState(()=>createClock(services,false))
  useEffect(()=>{
    clock.start()
    const remove=services.onWake(()=>clock.send({type:'tick'}))
    return ()=>{remove();clock.dispose()}
  },[clock,services])
  const v = useSyncExternalStore(clock.subscribe,clock.get,clock.get)
  const {send}=clock
  const [dialog,panel] = useState<Panel|null>(null)
  const [draft,change]=useState<Record<Mode,string>>({focus:'',short:'',long:''})
  function open(p:Panel) {
    change({focus:String(v.minutes.focus),short:String(v.minutes.short),long:String(v.minutes.long)})
    panel(p)
  }
  const invalid = modes.find(m=>!/^\d+$/.test(draft[m]) || +draft[m]<1 || +draft[m]>(m==='focus'?120:60))
  function save() {
    if(invalid)return
    send({type:'settings',minutes:{focus:+draft.focus,short:+draft.short,long:+draft.long}})
    panel(null)
  }
  const {width:w,height:h}=useViewport()
  const u=Math.min(1.5,w/460,h/800)
  const running=v.status==='running', done=v.status==='finished'
  const accent=v.mode==='focus'?red:v.mode==='short'?green:blue
  const action=done?(v.mode==='focus'?green:red):accent
  const roundButton={...light,width:60*u,height:60*u,radius:30*u,iconSize:25*u}
  const phase=names[v.mode]
  const hint=invalid?names[invalid]+'请输入 1 到 '+(invalid==='focus'?120:60)+' 的整数。':
    ((running||v.status==='paused') && Number(draft[v.mode])!==v.minutes[v.mode])?
      '保存会重置当前倒计时。':'每完成 4 次专注，可进行一次长休息。'
  return <Window title={(done?phase+'完成':v.text+' · '+phase)+' · 番茄时光'}
      background={v.mode==='focus'?'#FFFBF2':v.mode==='short'?'#E4F9EB':'#E4F4FF'}
      endColor={v.mode==='focus'?'#FFE7B7':'#FFF2CF'} progress={v.status==='idle'?undefined:v.progress}
      paused={v.status==='paused'}
      onKey={key=>{
        if(key==='Escape')panel(null)
        else if(key==='Enter' && dialog==='settings')save()
        else if(!dialog && key==='Space')send({type:'toggle'})
      }}>
    <Landscape pose={poseOf(v)}/>
    <Toolbar view={v} send={send} open={open}/>
    <Column absolute top={Math.max(w<610?74:80,h*(w<610?.17:.125))} width={w} align="center">
      <Row gap={3*u} padding={5*u} radius={34*u} background="#EBCFAF66">
        {modes.map(m=><Button key={m} testId={m} onPress={()=>{if(m!==v.mode)send({type:'mode',mode:m})}}
            selected={v.mode===m} width={119*u} height={45*u} radius={23*u} weight={600}
            fontSize={17*u} color={v.mode===m?'#FFFFFF':muted} background={v.mode===m?accent:undefined}>
          {names[m]}
        </Button>)}
      </Row>
      <Stack height={9*u}/>
      <Text testId="digits" {...center} width={w} height={190*u} fontSize={(v.text.length>5?120:144)*u}
          weight={700} color={done?accent:ink}>{v.text}</Text>
      <Stack height={6*u}/>
      <TextInput testId="task" label="专注事项" placeholder="✎  写下本次专注事项"
          value={v.task} onChangeText={task=>send({type:'task',task})} maxLength={80}
          {...center} fontSize={18*u} height={42*u} width={Math.min(w-50,398*u)}/>
      <Stack height={25*u}/>
      <Row gap={22*u} align="center">
        <Button {...roundButton} testId="reset" label="重置计时" icon={icons.reset} onPress={()=>send({type:'reset'})}/>
        <Button testId="primary" width={240*u} height={66*u} radius={34*u} fontSize={21*u} weight={700}
            icon={running?icons.pause:icons.play} iconSize={25*u} iconFill color="#FFFFFF" background={action}
            shadowY={4*u} shadow={action===red?'#BA3927':'#225341'} onPress={()=>send({type:'toggle'})}>
          {v.primary}
        </Button>
        <Button {...roundButton} testId="skip" label={'跳到'+v.next} icon={icons.skip} onPress={()=>send({type:'skip'})}/>
      </Row>
      <Stack height={30*u}/>
      <Rounds u={u} view={v} send={send}/>
    </Column>
    {dialog && <Stack modal absolute width={w} height={h} align="center" justify="center" background="#43342C61">
      <Column width={Math.min(408,w-24)} padding={w>380?26:16} gap={12} radius={24} background={paper} align="stretch">
        <Row align="center" justify="space-between">
          <Text color={ink} fontSize={22} weight={700}>{dialog==='stats'?'今日专注':'计时设置'}</Text>
          <Button testId="close-dialog" label="关闭" icon={icons.close} width={36} height={36} iconSize={17}
              {...light} radius={18} onPress={()=>panel(null)}/>
        </Row>
        {done && <Text {...center} live fontSize={14} color={muted}>{phase}完成 · 接下来{v.next}</Text>}
        {dialog==='stats' ? <>
          <Row gap={12} align="center" justify="center">
            <Image src="tomato.png" pixelated width={46} height={46}/>
            <Text testId="total" color={red} fontSize={56} weight={700}>{v.completed}</Text>
            <Text color={ink}>个番茄</Text>
          </Row>
          <Text {...center} testId="total-minutes" fontSize={18}>累计专注 {v.focusMinutes} 分钟</Text>
          <Stack height={5}/>
          <Button {...pill} background={accent} onPress={()=>panel(null)}>返回计时</Button>
        </> : <>
          {modes.map(m=><Minutes key={m} mode={m} value={draft[m]} edit={value=>change(old=>({...old,[m]:value}))}/>)}
          <Text live height={30} color={invalid?'#A83421':muted} fontSize={13}>{hint}</Text>
          <Row gap={12}>
            <Button {...pill} flex={1} width={0} background="#F4E6CB" color={ink} testId="cancel-settings" onPress={()=>panel(null)}>取消</Button>
            <Button {...pill} flex={1} width={0} background={accent} disabled={!!invalid} opacity={invalid?.52:1} testId="save-settings" onPress={save}>保存</Button>
          </Row>
        </>}
      </Column>
    </Stack>}
  </Window>
}
