import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { ReactNode } from 'react'
import { createRoot, type Commit, type EventBatch } from './index.ts'

export interface WindowOptions {
  executable: string
  title?: string
  onCommit?: (commit: Commit) => void
  onEvent?: (batch: EventBatch) => void
}

// One window per child. Closing stdin asks the native event loop to exit.
export function openWindow(tree: ReactNode, options: WindowOptions) {
  const child = spawn(options.executable, [options.title ?? 'React CPUI'], {
    stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
  })
  const lines = createInterface({ input: child.stdout })
  let failure: Error | undefined
  let stopped = false
  function close() {
    if (stopped) return
    stopped = true
    root.dispose()
    child.stdin.end()
  }
  function fail(e: Error) { failure ??= e; close() }
  let buffered = false
  let pending: string | undefined
  const write = (s: string) => { buffered = !child.stdin.write(s) }
  child.stdin.on('drain', () => {
    buffered = false
    const last = pending
    pending = undefined
    if (last && !stopped) write(last)
  })
  const root = createRoot(commit => {
    const data = JSON.stringify(commit) + '\n'
    if (buffered) pending = data
    else write(data)
    options.onCommit?.(commit)
  }, fail)
  child.stdin.on('error', error => {
    if (!stopped && (error as NodeJS.ErrnoException).code !== 'EPIPE') fail(error)
  })
  child.on('error', fail)
  lines.on('line', line => {
    if (stopped) return
    try {
      const batch: EventBatch = JSON.parse(line)
      options.onEvent?.(batch)
      root.dispatch(batch)
    } catch (error) { fail(error as Error) }
  })
  const closed = new Promise<void>((resolve, reject) => {
    child.once('close', (code, signal) => {
      close()
      if (failure) reject(failure)
      else if (code !== 0) reject(Error('CPUI exited with ' + (signal ?? code)))
      else resolve()
    })
  })
  root.render(tree)
  return { pid: child.pid, close, closed, render: root.render }
}
