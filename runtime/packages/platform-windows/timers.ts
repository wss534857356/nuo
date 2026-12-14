// Imported before React and scheduler. The WPF dispatcher owns the V8 thread.
const pending = new Map<number, () => void>()
let serial = 0
let closed = false
function schedule(fn: (...args: unknown[]) => void, delay = 0, ...args: unknown[]) {
  if (closed) return 0
  const id = ++serial
  pending.set(id, () => fn(...args))
  native.Schedule(id, Math.max(0, Math.ceil(delay)))
  return id
}
globalThis.__timer = (id: number) => {
  const fn = pending.get(id)
  pending.delete(id)
  if (fn && !closed) fn()
}
Object.assign(globalThis, {
  setTimeout: schedule,
  clearTimeout(id: number) {
    if (pending.delete(id) && typeof native.Cancel === 'function') native.Cancel(id)
  },
  queueMicrotask(fn: () => void) { Promise.resolve().then(fn).catch(e => native.Report(String(e))) },
  console: { log() {}, info() {}, warn() {}, error: (...args: unknown[]) => native.Report(args.join(' ')) },
})

export function closeTimers() {
  closed = true
  pending.clear()
}
