import type { ReactNode } from 'react'
import { createRenderer, type TreeNode } from '@nuo/renderer/reconciler'

export * from './components.tsx'

export interface Widget {
  id: number
  kind: string
  props: Record<string, unknown>
  children: Widget[]
}
export interface Commit { revision: number; ack: number; nodes: Widget[] }
export interface EventBatch {
  revision: number
  serial?: number
  events: { id: number; name: string; value: unknown }[]
}
export interface Root {
  render(tree: ReactNode): void
  dispatch(batch: EventBatch): void
  dispose(): void
}

const mount = createRenderer()
type Handler = (value: unknown) => void
const isHandler = /^on[A-Z]/

// A commit is a value snapshot. The Rust host can redraw it repeatedly
// without calling React. Functions and React children stay in JS.
export function createRoot(
  publish: (commit: Commit) => void,
  onError: (error: Error) => void = error => { throw error },
): Root {
  let revision = 0
  let ack = 0
  let snapshot: Widget[] = []
  let closed = false
  let listeners = new Map<number, Map<string, Handler>>()
  const root = mount(children => {
    const next = new Map<number, Map<string, Handler>>()
    function encode(node: TreeNode): Widget {
      const props: Widget['props'] = {}
      const handlers = new Map<string, Handler>()
      for (const [key, value] of Object.entries(node.props)) {
        if (key === 'children' || key === 'ref' || value === undefined) continue
        if (typeof value === 'function') {
          if (!isHandler.test(key)) throw Error('Invalid callback prop ' + key)
          handlers.set(key, value as Handler)
          props[key] = true
        } else {
          if (typeof value === 'number' && !Number.isFinite(value)) throw Error('Non-finite prop ' + key)
          props[key] = value
        }
      }
      if (handlers.size && !props.disabled) next.set(node.token, handlers)
      return { id: node.token, kind: node.type, props, children: node.children.filter(n => !n.hidden).map(encode) }
    }
    const nodes = children.map(encode)
    listeners = next
    snapshot = nodes
    publish({ revision: ++revision, ack, nodes })
  }, onError)

  return {
    render: tree => root.render(tree),
    dispatch(batch) {
      if (closed || !Number.isSafeInteger(batch.revision) || batch.revision < 1 || batch.revision > revision) return
      if (batch.serial !== undefined) {
        if (!Number.isSafeInteger(batch.serial) || batch.serial <= ack) return
        ack = batch.serial
      }
      const before = revision
      // Token IDs never get reused. Rapid input can be in flight over stdio
      // when a new snapshot arrives. Only target controls still mounted.
      root.event(() => {
        for (const { id, name, value } of batch.events) listeners.get(id)?.get(name)?.(value)
      })
      // A controlled input may reject a change. Return the committed value
      // even when React skipped the update so the host can drop its draft.
      if (!closed && before === revision && batch.serial && batch.events.some(e => e.name === 'onChange')) {
        publish({ revision, ack, nodes: snapshot })
      }
    },
    dispose() {
      if (closed) return
      closed = true
      listeners.clear()
      root.dispose()
    },
  }
}
