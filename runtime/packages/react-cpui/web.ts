import type { ReactNode } from 'react'
import { createRoot, type Commit, type EventBatch } from './index.ts'

export interface Bindings {
  mount(id: string, initial: string, emit: (json: string) => void): void
  submit(json: string): void
}

// winit owns one browser event loop for the lifetime of the page.
export function renderToCanvas(tree: ReactNode, host: Bindings, canvas: HTMLCanvasElement, options: {
  onCommit?: (commit: Commit) => void
  onEvent?: (batch: EventBatch) => void
  onError?: (error: Error) => void
} = {}) {
  if (!canvas.id || document.getElementById(canvas.id) !== canvas) throw Error('Give the mounted canvas a unique id')
  let started = false
  const root = createRoot(commit => {
    const data = JSON.stringify(commit)
    if (started) host.submit(data)
    else {
      host.mount(canvas.id, data, json => queueMicrotask(() => {
        const batch: EventBatch = JSON.parse(json)
        options.onEvent?.(batch)
        root.dispatch(batch)
      }))
      started = true
    }
    options.onCommit?.(commit)
  }, options.onError)
  root.render(tree)
  return { render: root.render, unmount: () => root.render(null) }
}
