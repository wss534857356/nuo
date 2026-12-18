import assert from 'node:assert/strict'
import { useState } from 'react'
import { Button, Column, Text, TextInput, createRoot, type Commit } from './index.ts'

let fail!: (error: Error) => void
const error = new Promise<never>((_, reject) => { fail = reject })
const commits: Commit[] = []
let ready!: () => void
const wait = () => Promise.race([error, new Promise<void>(ok => { ready = ok })])
const root = createRoot(c => { commits.push(JSON.parse(JSON.stringify(c))); ready() }, fail)
let clicks = 0
function Counter({ reverse, disabled = false }: { reverse: boolean; disabled?: boolean }) {
  const [n, set] = useState(0)
  const label = <Text key="text">Count {n}</Text>
  const plus = <Button key="button" disabled={disabled} onClick={() => {
    clicks++
    set(v => v + 1)
  }}>Add</Button>
  return <Column>{reverse ? [plus, label] : [label, plus]}</Column>
}

async function render(node: React.ReactNode) {
  const pending = wait()
  root.render(node)
  await pending
  return commits.at(-1)!.nodes[0]
}

const first = await render(<Counter reverse={false} />)
const target = first.children[1].id
assert.deepEqual(first.children[1].props, { disabled: false, onClick: true, text: 'Add' })
const click = { revision: 1, events: [{id:target, name:'onClick', value:null}] }
root.dispatch(click)
assert.equal(commits.at(-1)!.nodes[0].children[0].props.text, 'Count 1')
const reordered = await render(<Counter reverse />)
assert.equal(reordered.children[0].id, target)
root.dispatch(click)
assert.equal(commits.at(-1)!.nodes[0].children[1].props.text, 'Count 2')
root.dispatch({...click, revision: 9000})
await render(<Counter reverse disabled />)
root.dispatch(click)
await render(<Text>Done</Text>)
root.dispatch(click)
let changes = 0
const name = await render(<TextInput value="Fixed" onChange={() => { changes++ }} />)
const rejected = { revision: 7, serial: 1, events: [{id:name.id,name:'onChange',value:'Edit'}] }
root.dispatch(rejected)
root.dispatch(rejected)
assert.equal(changes, 1)
assert.equal(commits.at(-1)!.ack, 1)
assert.equal(commits.at(-1)!.nodes[0].props.value, 'Fixed')
root.dispose()
root.dispatch(click)
assert.equal(clicks, 2)
assert.deepEqual(commits.map(c => c.revision), [1,2,3,4,5,6,7,7])
console.log('React commits, keyed reorder, callback lifetime and disposal passed')
