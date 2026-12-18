import { useState } from 'react'
import { Button, Column, Heading, Row, Text } from 'react-cpui'

export default function Counter() {
  const [count, setCount] = useState(0)
  return (
    <Column width="fill" height="fill" align="center" justify="center" gap={20}>
      <Heading>React CPUI</Heading>
      <Text fontSize={36}>Count {count}</Text>
      <Row gap={12}>
        <Button onClick={() => setCount(0)} disabled={!count}>Reset</Button>
        <Button variant="primary" onClick={() => setCount(n => n + 1)}>Add one</Button>
      </Row>
    </Column>
  )
}
