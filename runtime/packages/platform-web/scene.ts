import type { CanvasKit } from 'canvaskit-wasm'
import { decodeReplace, semanticsMatch, type Presentation, type Replace } from '@paper/protocol'
import type { HostEvent, Widget } from '@paper/runtime/host'
import type { Drawing } from './resources.ts'

type Send = (event: HostEvent) => void
type View = ReturnType<typeof fit>
type Pointer = { id: number; x: number; y: number }
type Snapshot = { frame: Replace; semantics: Presentation['semantics'] }

// One letterbox transform for canvas, accessible controls and pointer samples.
function fit(node: Widget, frame: Replace) {
  const border = node.borderWidth ?? 0
  const w = Math.max(0, node.width - 2 * border), h = Math.max(0, node.height - 2 * border)
  const [x, y, width, height] = frame.viewBox
  const scale = Math.min(w / width, h / height)
  const left = (w - width * scale) / 2
  const top = (h - height * scale) / 2
  return {
    left, top, scale, width: width * scale, height: height * scale,
    point(target: HTMLElement, e: PointerEvent) {
      const bounds = target.getBoundingClientRect()
      return { x: x + (e.clientX - bounds.left - border - left) / scale,
        y: y + (e.clientY - bounds.top - border - top) / scale }
    }
  }
}
function position(el: HTMLElement, x: number, y: number, width: number, height: number) {
  Object.assign(el.style, { left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px' })
}
function raster(kit: CanvasKit, node: Widget, frame: Replace, view: View) {
  const [x, y, w, h] = frame.viewBox
  const viewportScale = view.scale * Math.min(3, devicePixelRatio || 1)
  const scale = Math.min(node.pixelated ? 1 : viewportScale, 4096 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  position(canvas, view.left, view.top, view.width, view.height)
  if (node.pixelated) canvas.style.imageRendering = 'pixelated'
  canvas.setAttribute('aria-hidden', 'true')
  const surface = kit.MakeSWCanvasSurface(canvas)
  if (!surface) throw Error('无法创建绘图表面')
  let paint: InstanceType<CanvasKit['Paint']> | undefined
  try {
    const ctx = surface.getCanvas()
    ctx.clear(kit.TRANSPARENT)
    paint = new kit.Paint()
    paint.setAntiAlias(!node.pixelated)
    const sx = canvas.width / w, sy = canvas.height / h
    const edge = node.pixelated ? Math.round : (v: number) => v
    const outline = node.showIds && !node.pixelated
    for (const item of frame.rects) {
      if (item.fill.endsWith('00') && !outline) continue
      // Round shared endpoints, never sizes, so adjacent cells cannot leave a seam.
      const left = edge((item.x - x) * sx), top = edge((item.y - y) * sy)
      const right = edge((item.x + item.width - x) * sx), bottom = edge((item.y + item.height - y) * sy)
      const rect = kit.XYWHRect(left, top, right - left, bottom - top)
      paint.setStyle(kit.PaintStyle.Fill)
      paint.setColor(kit.parseColorString(item.fill))
      ctx.drawRect(rect, paint)
      if (outline) {
        paint.setStyle(kit.PaintStyle.Stroke)
        paint.setStrokeWidth(Math.max(1, 1.25 * sx / (view.scale || 1)))
        paint.setColor(kit.Color(28, 49, 49, .55))
        ctx.drawRect(rect, paint)
      }
    }
    surface.flush()
  } finally {
    paint?.delete()
    surface.dispose()
  }
  return canvas
}

// The presenter prepares a detached candidate. Keep the old bitmap, event
// stamp and semantic buttons together if allocation or decoding fails.
export function createScene(element: HTMLElement, drawing: Drawing, send: Send, initial: Widget) {
  let node = initial
  let disposed = false
  let active: Snapshot | null = null
  let transform: View | null = null
  let down: Pointer | null = null
  let density = devicePixelRatio
  let failure: HTMLElement | undefined
  const { token } = node
  function error(e: unknown) {
    if (!failure) {
      failure = document.createElement('div')
      failure.className = 'ui-retry'
      failure.role = 'alert'
      const retry = document.createElement('button')
      retry.type = 'button'
      retry.textContent = '重试'
      retry.onclick = () => send({ kind: 'retry', token })
      failure.append(document.createElement('span'), retry)
      element.append(failure)
    }
    failure.firstElementChild!.textContent = e instanceof Error ? e.message : String(e)
  }
  function emit(frame: Replace, details: {source: 1; downX: number; downY: number; x: number; y: number} |
    {source: 2 | 3; id: number}) {
    if (node.disabled || frame !== active?.frame) return
    const { session, view, revision } = frame
    send({ kind: 'press', token, session, view, revision, ...details })
  }
  element.onpointerdown = e => {
    if (!active || !transform?.scale || !e.isPrimary || e.button !== 0 || node.disabled ||
        failure?.contains(e.target as Node)) return
    down = { id: e.pointerId, ...transform.point(element, e) }
    element.setPointerCapture(e.pointerId)
  }
  element.onpointerup = e => {
    if (!active || !transform?.scale || !down || e.pointerId !== down.id) return
    const start = down
    down = null
    emit(active.frame, { source: 1, downX: start.x, downY: start.y, ...transform.point(element, e) })
  }
  element.onpointercancel = element.onlostpointercapture = e => {
    if (down?.id === e.pointerId) down = null
  }
  function draw(next: Snapshot, redraw = false) {
    const { frame, semantics } = next
    const view = fit(node, frame)
    const fragment = document.createDocumentFragment()
    if (!drawing.current) throw Error('画布资源尚未就绪')
    fragment.append(raster(drawing.current, node, frame, view))
    const labels = new Map(semantics.map(entry => [entry.id, entry.label]))
    const [x, y, width, height] = frame.viewBox
    const focus = document.activeElement
    const focused = focus instanceof HTMLElement && element.contains(focus) ? focus.dataset.node : undefined
    let restore: HTMLButtonElement | undefined
    for (const r of frame.rects) {
      const label = labels.get(r.id)
      if (!node.showIds && !label) continue
      const left = Math.max(r.x, x), right = Math.min(r.x + r.width, x + width)
      const top = Math.max(r.y, y), bottom = Math.min(r.y + r.height, y + height)
      if (left >= right || top >= bottom) continue
      const region = document.createElement(label ? 'button' : 'span')
      const w = (right - left) * view.scale, h = (bottom - top) * view.scale
      position(region, view.left + (left - x) * view.scale, view.top + (top - y) * view.scale, w, h)
      region.dataset.node = String(r.id)
      region.dataset.x = String(r.x)
      if (region instanceof HTMLButtonElement && label) {
        region.type = 'button'
        region.disabled = !!node.disabled
        region.setAttribute('aria-label', label)
        region.onkeydown = e => {
          if (e.isComposing || (e.key !== 'Enter' && e.key !== ' ')) return
          e.preventDefault()
          if (!e.repeat) emit(frame, { source: 2, id: r.id })
        }
        // Physical pointer presses travel through the C++ hit tester.
        region.onclick = e => { if (e.detail === 0) emit(frame, { source: 3, id: r.id }) }
        if (region.dataset.node === focused) restore = region
      } else region.setAttribute('aria-hidden', 'true')
      if (node.showIds && Math.min(w, h) >= 22) {
        region.style.fontSize = Math.min(25, Math.max(12, Math.min(w, h) * .15)) + 'px'
        region.style.padding = Math.min(12, Math.min(w, h) * .07) + 'px'
        region.textContent = String(r.id)
      }
      fragment.append(region)
    }
    if (redraw && failure) fragment.append(failure)
    else failure = undefined
    down = null
    active = next
    transform = view
    density = devicePixelRatio
    element.dataset.session = String(frame.session)
    element.dataset.view = String(frame.view)
    element.dataset.revision = String(frame.revision)
    element.dataset.interactive = String(!!semantics.length && !node.disabled)
    element.replaceChildren(fragment)
    restore?.focus({ preventScroll: true })
  }
  function present(data: Presentation) {
    if (disposed) throw Error('Inactive surface')
    try {
      const frame = decodeReplace(data.bytes)
      if (!semanticsMatch(frame, data)) throw Error('图形与辅助操作不一致')
      draw({ frame, semantics: data.semantics })
    } catch (e) {
      error(e)
      throw e
    }
  }
  return {
    update(widget: Widget) {
      const old = node
      node = widget
      if (old.x !== node.x || old.y !== node.y) down = null
      if (active && (density !== devicePixelRatio || old.width !== node.width || old.height !== node.height ||
          old.pixelated !== node.pixelated || old.showIds !== node.showIds ||
          old.borderWidth !== node.borderWidth || old.disabled !== node.disabled)) {
        try { draw(active, true) } catch (e) { error(e) }
      }
    },
    present,
    prepare(data: Presentation) {
      const swap = () => present(data)
      if (drawing.current) return swap
      element.setAttribute('aria-busy', 'true')
      if (!failure) {
        const progress = document.createElement('progress')
        progress.setAttribute('aria-label', '载入画布')
        progress.style.cssText = 'position:absolute;left:25%;top:45%;width:50%;height:8px'
        element.replaceChildren(progress)
      }
      return drawing.load().then(() => swap, e => {
        if (!disposed) {
          element.querySelector('progress')?.remove()
          error(e)
        }
        throw e
      }).finally(() => { if (!disposed) element.removeAttribute('aria-busy') })
    },
    dispose() {
      disposed = true
      active = transform = down = null
      element.onpointerdown = element.onpointerup = element.onpointercancel = element.onlostpointercapture = null
      element.replaceChildren()
    }
  }
}
