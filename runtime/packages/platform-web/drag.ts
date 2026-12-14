import type { HostEvent, HostFrame, Widget } from '@nuo/runtime/host'

// Capture on the stable viewport instead of the movable hit region. React
// can move the source in paint order without interrupting the pointer stream.
export function createDrag(root: HTMLElement, modal: HTMLDialogElement, send: (event: HostEvent) => void) {
  let active: { token: number; cancel: (defer?: boolean) => void } | undefined

  function start(e: PointerEvent, node: Widget) {
    if (active || node.disabled || !e.isPrimary || e.button !== 0) return
    const { token } = node
    const { pointerId } = e
    const viewport = node.modal ? modal : root
    const handlers = new AbortController()
    const { signal } = handlers
    const original = viewport.style.cursor
    function point(p: PointerEvent) {
      const rect = root.getBoundingClientRect()
      return { x: p.clientX - rect.left + viewport.scrollLeft, y: p.clientY - rect.top + viewport.scrollTop }
    }
    let last = point(e)
    function finish(phase: 'up' | 'cancel', defer = false) {
      if (signal.aborted) return
      handlers.abort()
      active = undefined
      viewport.style.cursor = original
      if (viewport.hasPointerCapture(pointerId)) viewport.releasePointerCapture(pointerId)
      const end = () => send({ kind: 'drag', token, phase, ...last })
      if (defer) queueMicrotask(end)
      else end()
    }
    const cancel = () => finish('cancel')
    e.preventDefault()
    viewport.setPointerCapture(pointerId)
    viewport.style.cursor = node.cursor === 'grab' ? 'grabbing' : node.cursor ?? 'default'
    active = { token, cancel: defer => finish('cancel', defer) }
    viewport.addEventListener('pointermove', p => {
      if (p.pointerId !== pointerId) return
      if (p.pointerType === 'mouse' && !(p.buttons & 1)) return cancel()
      last = point(p)
      send({ kind: 'drag', token, phase: 'move', ...last })
    }, { signal })
    viewport.addEventListener('pointerup', p => {
      if (p.pointerId !== pointerId) return
      last = point(p)
      finish('up')
    }, { signal })
    viewport.addEventListener('pointercancel', p => {
      if (p.pointerId === pointerId) cancel()
    }, { signal })
    viewport.addEventListener('lostpointercapture', p => {
      if (p.pointerId === pointerId && p.target === viewport) cancel()
    }, { signal })
    window.addEventListener('blur', cancel, { signal })
    window.addEventListener('pagehide', cancel, { signal })
    document.addEventListener('visibilitychange', () => { if (document.hidden) cancel() }, { signal })
    window.addEventListener('keydown', key => {
      if (key.key === 'Escape' && !key.isComposing) { key.preventDefault(); cancel() }
    }, { signal, capture: true })
    send({ kind: 'drag', token, phase: 'down', ...last })
  }
  return {
    start,
    reconcile(frame: HostFrame) {
      if (!active) return
      const source = frame.nodes.find(n => n.token === active!.token)
      // A React commit must not synchronously dispatch another render.
      if (source?.kind !== 'drag' || source.disabled || !!source.modal !== !!frame.modal) active.cancel(true)
    },
    cancel() { active?.cancel() }
  }
}
