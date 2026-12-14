import { useState } from 'react'
import { Window, Column, Row, Button, Text } from '@paper/components'

// The smallest complete app. No manifest, stylesheets, native code or host entry.
export default function Counter() {
  const [count,setCount] = useState(0)
  const key = {width:74,height:54,radius:16,fontSize:27,background:'#155C53',color:'#FFFFFF'}
  return <Window title="计数器" background="#F0F4EC" align="center" justify="center">
    <Column align="center" gap={22} padding={25} radius={28} background="#FFFFFF">
      <Text color="#315E55" fontSize={22} weight={600}>计数器</Text>
      <Text testId="count" fontSize={68} color="#193C37" weight={700}>{count}</Text>
      <Row gap={12} align="center">
        <Button {...key} label="减一" testId="minus" onPress={()=>setCount(c=>c-1)}>−</Button>
        <Button {...key} background="#E6F2E9" color="#155C53" fontSize={16}
                testId="clear" onPress={()=>setCount(0)}>清零</Button>
        <Button {...key} label="加一" testId="plus" onPress={()=>setCount(c=>c+1)}>+</Button>
      </Row>
    </Column>
  </Window>
}
