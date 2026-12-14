import { applySceneFrame, copyBackdrops, sameBackdrops, semanticsMatch, type Presentation, type Replace } from '@nuo/protocol'
import { createRaster, sceneScale, type PaintedFrame, type RasterResult } from './raster.ts'
import type { BitmapFrame } from './worker-raster.ts'
import type { HostEvent, Widget } from '@nuo/runtime/host'
import type { Drawing } from './resources.ts'

type Send = (event: HostEvent) => void
type View = ReturnType<typeof fit>
type Pointer = { id: number; x: number; y: number }
type Snapshot = { frame: PaintedFrame; semantics: Presentation['semantics']; kind: number; bytes: number }

// One letterbox transform for canvas, accessible controls and pointer samples.
function fit(node: Widget, frame: Replace) {
  const border = node.borderWidth ?? 0
  const w = Math.max(0, node.width - 2 * border), h = Math.max(0, node.height - 2 * border)
  const [x, y, width, height] = frame.viewBox
  const scale = sceneScale(node, frame)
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

type Display = RasterResult<HTMLCanvasElement>
function copyBitmap(previous: Display | null, { bitmap, mode, painted, dirtyPixels }: BitmapFrame): Display {
  const { width, height } = bitmap
  if (!width || !height || width > 4096 || height > 4096) throw Error('Invalid scene bitmap')
  let canvas = previous?.canvas
  if (!canvas || mode === 'full' || canvas.width !== width || canvas.height !== height) {
    canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.setAttribute('aria-hidden', 'true')
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw Error('无法获取绘图上下文')
  // A single copy replaces transparent pixels as well. The transport still
  // owns the transferable and closes it after this synchronous presentation.
  ctx.save()
  try {
    ctx.globalCompositeOperation = 'copy'
    ctx.drawImage(bitmap, 0, 0)
  } finally { ctx.restore() }
  return { canvas, mode, painted, dirtyPixels }
}

// Resize may resend a full packet with the same stamp. Only raster dimensions
// may change; the input scene and accessible actions must remain identical.
function unchanged(previous: Snapshot, b: PaintedFrame, data: Presentation) {
  const a = previous.frame
  if (!sameBackdrops(a.backdrops,b.backdrops)) return false
  const labels = new Map(data.semantics.map(entry => [entry.id, entry.label]))
  return previous.semantics.every(entry => labels.get(entry.id) === entry.label) &&
    a.viewBox.every((v,i) => v === b.viewBox[i]) && a.rects.length === b.rects.length &&
    a.rects.every((r,i) => {
      const next = b.rects[i]
      return r.id === next.id && r.x === next.x && r.y === next.y && r.width === next.width &&
        r.height === next.height && r.flags === next.flags && r.fill === next.fill
    })
}

// The presenter prepares a detached candidate. Keep the old bitmap, event
// stamp and semantic buttons together if allocation or decoding fails.
export function createScene(element: HTMLElement, drawing: Drawing, send: Send, initial: Widget, remote = false) {
  const raster = remote ? null : createRaster()
  let displayed: Display | null = null
  let node = initial
  let disposed = false
  let active: Snapshot | null = null
  let transform: View | null = null
  let down: Pointer | null = null
  let density = devicePixelRatio
  let failure: HTMLElement | undefined
  const { token } = node
  const transparency=matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)')
  function updatePreference() {
    if (active?.frame.backdrops?.length && !disposed)
      try { draw(active,true) } catch (e) { error(e) }
  }
  if(!remote) transparency.addEventListener('change',updatePreference)
  function loading() {
    element.setAttribute('aria-busy','true')
    if (failure) return
    const progress = document.createElement('progress')
    progress.setAttribute('aria-label', '载入画布')
    progress.style.cssText = 'position:absolute;left:25%;top:45%;width:50%;height:8px'
    element.replaceChildren(progress)
  }
  if(remote)loading()
  function error(e: unknown) {
    if (disposed) return
    element.removeAttribute('aria-busy')
    element.querySelector('progress')?.remove()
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
  function draw(next: Snapshot, redraw = false, pixels?: BitmapFrame) {
    const { frame, semantics } = next
    const view = fit(node, frame)
    const fragment = document.createDocumentFragment()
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
    const base = !redraw && next.kind === 6 ? active?.frame ?? null : null
    // While waiting for the worker's new resolution, fit the prior bitmap
    // and its semantic overlays to the new viewport with the same transform.
    let nextDisplay = displayed
    if (pixels) nextDisplay = copyBitmap(displayed, pixels)
    else if (!remote) {
      if (!drawing.current || !raster) throw Error('画布资源尚未就绪')
      nextDisplay = raster.draw(drawing.current, node, frame, view.scale, base,devicePixelRatio,transparency.matches)
    }
    if (!nextDisplay) throw Error('Missing scene bitmap')
    const { canvas, mode, painted, dirtyPixels } = nextDisplay
    if (mode === 'full' || remote) {
      position(canvas, view.left, view.top, view.width, view.height)
      canvas.style.imageRendering = node.pixelated ? 'pixelated' : ''
    }
    if (redraw && failure) fragment.append(failure)
    else failure = undefined
    if (canvas !== element.firstChild || element.childNodes.length !== 1 || fragment.hasChildNodes()) {
      element.replaceChildren(canvas, fragment)
    }
    down = null
    displayed = nextDisplay
    active = next
    transform = view
    density = devicePixelRatio
    element.dataset.session = String(frame.session)
    element.dataset.view = String(frame.view)
    element.dataset.revision = String(frame.revision)
    element.removeAttribute('aria-busy')
    element.dataset.interactive = String(!!semantics.length && !node.disabled)
    element.dataset.packetKind = String(next.kind)
    element.dataset.packetBytes = String(next.bytes)
    element.dataset.rasterMode = mode
    element.dataset.shapeCount = String(frame.rects.length)
    element.dataset.paintedCount = String(painted)
    element.dataset.backdropCount = String(frame.backdrops?.length ?? 0)
    element.dataset.dirtyPixels = String(dirtyPixels)
    restore?.focus({ preventScroll: true })
  }
  function present(data: Presentation, pixels?: BitmapFrame) {
    if (disposed) throw Error('Inactive surface')
    if (remote !== !!pixels) throw Error('Mismatched scene presentation mode')
    try {
      const frame:PaintedFrame = applySceneFrame(active?.frame ?? null, data.bytes)
      frame.backdrops=copyBackdrops(data.backdrops,frame.rects.length)
      if (!semanticsMatch(frame, data)) throw Error('图形与辅助操作不一致')
      const kind = new DataView(data.bytes.buffer, data.bytes.byteOffset, data.bytes.byteLength).getUint16(4, true)
      if (remote) {
        if (frame.view !== token) throw Error('Wrong scene view')
        if (active) {
          const { session, revision } = active.frame
          if (frame.session < session || (frame.session === session && frame.revision < revision)) {
            throw Error('Stale scene bitmap')
          }
          if (frame.session === session && frame.revision === revision &&
              (kind !== 1 || !unchanged(active, frame, data))) {
            throw Error('Changed scene with duplicate revision')
          }
        }
      }
      draw({ frame, semantics: data.semantics, kind, bytes: data.bytes.byteLength }, false, pixels)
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
    present: (data: Presentation) => present(data),
    presentBitmap: (data: Presentation, frame: BitmapFrame) => present(data, frame),
    bitmapError: (message: string) => error(message),
    prepare(data: Presentation) {
      if (remote) throw Error('Worker scenes require a bitmap')
      const swap = () => present(data)
      if (drawing.current) return swap
      loading()
      return drawing.load().then(() => swap, e => {
        if (!disposed) error(e)
        throw e
      }).finally(() => { if (!disposed) element.removeAttribute('aria-busy') })
    },
    dispose() {
      disposed = true
      transparency.removeEventListener('change',updatePreference)
      raster?.dispose()
      displayed = null
      active = transform = down = null
      element.onpointerdown = element.onpointerup = element.onpointercancel = element.onlostpointercapture = null
      element.replaceChildren()
    }
  }
}
