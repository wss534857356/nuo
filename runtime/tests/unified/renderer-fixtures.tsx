import { startTransition, Suspense, use, useLayoutEffect, useState, type ReactNode } from 'react'
import { Button, Column, Image, Rect, Row, SceneView, Spacer, Stack, Text, TextInput, Window } from '@paper/components'
import { useViewport } from '@paper/runtime'

export function MeasuredWindow() {
  const { width, height } = useViewport()
  return <Window title={width + '×' + height}>
    <Column testId="column" width={width} height={height} padding={[10, 20]} gap={5} align="stretch">
      <Row testId="row" height={40} align="center" gap={10}>
        <Text testId="title" fontSize={20} weight={600}>标题</Text>
        <Spacer />
        <Button testId="action" width={50} height={20} onPress={() => {}}>进入</Button>
      </Row>
      <Stack testId="stack" flex={1} align="center" justify="center">
        <Text testId="caption">说明</Text>
        <Image testId="badge" src="badge" width={7} height={8} absolute left={-1} top={4} />
      </Stack>
    </Column>
  </Window>
}

type Log = (entry: string) => void

export function Buttons({ ids, log, tag }: { ids: string[]; log: Log; tag: string }) {
  return <Window title="Keys">
    <Row>{ids.map(id =>
      <Button key={id} testId={id} disabled={id === 'off'} onPress={() => log(tag + id)}>{id}</Button>
    )}</Row>
  </Window>
}

const box = [0, 0, 80, 40] as const

function Board({ name, log, moved = false }: { name: string; log: Log; moved?: boolean }) {
  return <SceneView testId={name} viewBox={box} width={160} height={80}>
    <Rect id={7} x={0} y={0} width={40} height={40} fill="#a4dac4" label="后"
      onPress={() => log(name + ':7')} />
    <Rect id={9} x={moved ? 60 : 10} y={10} width={20} height={20} fill="#ffb564" label="前"
      onPress={() => log(name + ':9')} />
  </SceneView>
}

export function Controls({ modal, moved, log }: { modal?: boolean; moved?: boolean; log: Log }) {
  const controls = (name: string) => <Column>
    <Button testId={name + '-button'} onPress={() => log(name + '-button')}>点击</Button>
    <TextInput testId={name + '-input'} value="" onChangeText={text => log(name + ':' + text)} />
    <Board name={name} moved={moved} log={log} />
  </Column>
  return <Window title="Modal" onKey={key => log(key)}>
    {controls('base')}
    {modal && <Stack modal>{controls('dialog')}</Stack>}
  </Window>
}

type Pause = { wait: Promise<void>; attempted: () => void }
function Deferred({ gate, children }: { gate?: Pause; children: ReactNode }) {
  if (gate) {
    gate.attempted()
    use(gate.wait)
  }
  return children
}

export function AsyncLayer({ gate, second, transition, log }: {
  gate: Pause; second?: Pause; transition: boolean; log: Log
}) {
  const [attempt, setAttempt] = useState(0)
  const change = () => setAttempt(previous => previous + 1)
  useLayoutEffect(() => () => log('cleanup'), [log])
  return <Window title="Suspense">
    <Button testId="load" onPress={() => transition ? startTransition(change) : change()}>等待</Button>
    <SceneView testId="board" viewBox={box} width={160} height={80}>
      <Rect id={7} x={0} y={0} width={40} height={40} fill="#a4dac4" />
      <Suspense fallback={
        <Rect id={11} x={10} y={10} width={20} height={20} fill="#cccccc"
          label="加载" onPress={() => log('fallback')} />
      }>
        <Deferred gate={attempt === 1 ? gate : attempt === 2 ? second : undefined}>
          <Rect id={9} x={10} y={10} width={20} height={20} fill="#ffb564"
            label="操作" onPress={() => log(attempt ? 'ready' : 'original')} />
        </Deferred>
      </Suspense>
    </SceneView>
  </Window>
}
