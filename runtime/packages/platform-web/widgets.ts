import type { Drawing } from './resources.ts'
import type { DragPatch, HostEvent, HostFrame, Widget, MotionPatch } from '@nuo/runtime/host'
import { createScene } from './scene.ts'
import { createDrag } from './drag.ts'

const tags = {
  box: 'div', text: 'span', input: 'input', button: 'button', image: 'img', scene: 'section',
  path: 'div', drag: 'div'
} as const
type Send = (event: HostEvent) => void
interface Entry {
  node: Widget
  element: HTMLElement
  scene?: ReturnType<typeof createScene>
  composing?: boolean
  published?: string
}

function attr(el: HTMLElement, name: string, value?: string | boolean) {
  if (value == null) el.removeAttribute(name)
  else if (el.getAttribute(name) !== String(value)) el.setAttribute(name, String(value))
}

function style(el: HTMLElement, w: Widget) {
  const align = w.textAlign || (w.kind === 'button' ? 'center' : 'left')
  const bg = w.background || 'transparent'
  const fill = w.endColor ? 'linear-gradient(' + bg + ',' + w.endColor + ')' : bg
  const grid = !w.grid ? '' : w.kind === 'box'
    ? 'radial-gradient(circle, #cdd6d3 1px, transparent 1px) 0 0 / 22px 22px border-box, '
    : 'radial-gradient(circle, #cfded5 1px, transparent 1px) center / 19px 19px, '
  const border = w.borderWidth ?? 0
  Object.assign(el.style, {
    transform: '', translate: '',
    left: w.x + 'px', top: w.y + 'px', width: w.width + 'px', height: w.height + 'px',
    background: grid + fill, borderRadius: (w.radius ?? 0) + 'px',
    border: w.paragraph ? 'none' : border + 'px solid ' + (w.borderColor || 'transparent'),
    boxShadow: w.shadow ? '0 ' + (w.shadowY ?? 0) + 'px 0 ' + w.shadow : '',
    opacity: String(w.opacity ?? 1), imageRendering: w.pixelated ? 'pixelated' : '',
    color: w.color ?? 'inherit', fontWeight: String(w.weight ?? 400),
    fontSize: (w.fontSize ?? 16) + 'px', textAlign: align,
    lineHeight: w.kind === 'text' ? (w.paragraph?.lineHeight ?? Math.max(0, w.height - border * 2)) + 'px' : '',
    justifyContent: align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start'
  })
  if (w.backdrop) {
    const {sigma,saturation,fallback}=w.backdrop
    const effects='blur('+sigma+'px) saturate('+saturation+')'
    el.dataset.backdrop='widget'
    el.style.setProperty('--nuo-backdrop',effects)
    el.style.setProperty('--nuo-fallback',fallback)
  } else if (el.hasAttribute('data-backdrop')) {
    delete el.dataset.backdrop
    el.style.removeProperty('--nuo-backdrop')
    el.style.removeProperty('--nuo-fallback')
  }
  attr(el, 'data-testid', w.testId)
  attr(el, 'aria-label', w.label ?? (w.paragraph ? w.text : undefined))
  attr(el, 'aria-live', w.live ? 'polite' : undefined)
  if (w.kind === 'box' || w.kind === 'path') attr(el, 'aria-hidden', true)
}

function updateText(el: HTMLElement, w: Widget, old: Widget, fresh: boolean) {
  const paragraph = w.paragraph
  if (!paragraph) {
    if (old.paragraph) {
      el.removeAttribute('data-line-count')
      el.removeAttribute('data-truncated')
      el.removeAttribute('data-text-engine')
      el.removeAttribute('role')
      el.style.removeProperty('--paragraph-border')
    }
    if (old.paragraph || el.textContent !== (w.text ?? '')) el.textContent = w.text ?? ''
    return
  }
  // Paint the border separately so fractional CSS border snapping cannot
  // displace positions that already include the widget's own padding.
  el.style.setProperty('--paragraph-border', (w.borderWidth ?? 0) + 'px solid ' + (w.borderColor || 'transparent'))
  if (!fresh && old.paragraph === paragraph) return
  // A single accessible name retains the original string including any
  // ellipsized tail. Do not announce the positioned fragments a second time.
  el.setAttribute('role', 'group')
  attr(el, 'data-text-engine', paragraph.engine)
  el.dataset.lineCount = String(paragraph.lines.length)
  el.dataset.truncated = String(paragraph.truncated)
  const lines = document.createDocumentFragment()
  paragraph.lines.forEach((line, index) => {
    const span = document.createElement('span')
    span.dataset.line = String(index)
    span.setAttribute('aria-hidden', 'true')
    span.style.left = line.x + 'px'
    span.style.top = line.y + 'px'
    span.style.width = line.width + 'px'
    if (line.runs?.length) {
      line.runs.forEach((run, i) => {
        const part = document.createElement('span')
        part.dataset.run = String(i)
        part.style.left = run.x + 'px'
        part.textContent = run.text
        span.append(part)
      })
    } else span.textContent = line.text
    lines.append(span)
  })
  el.replaceChildren(lines)
}

function vector(w: Widget, button: boolean) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const path = document.createElementNS(ns, 'path')
  svg.setAttribute('aria-hidden', 'true')
  if (button) {
    svg.setAttribute('width', String(w.iconSize ?? 20))
    svg.setAttribute('height', String(w.iconSize ?? 20))
    svg.setAttribute('viewBox', '0 0 24 24')
  }
  // Free paths have no viewBox: one SVG unit is one local logical pixel.
  path.setAttribute('d', button ? w.icon! : w.d ?? '')
  path.setAttribute('fill', button ? (w.iconFill ? 'currentColor' : 'none') : w.fill ?? 'none')
  path.setAttribute('stroke', button && w.iconFill ? 'none' : 'currentColor')
  path.setAttribute('stroke-width', String(button ? 2 : w.strokeWidth ?? 1))
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  return svg
}

type Field = HTMLInputElement | HTMLTextAreaElement
function bindInput(el: Field, entry: Entry, send: Send) {
  function publish() {
    if (entry.composing || !el.isConnected || el.value === entry.published) return
    entry.published = el.value
    send({ kind: 'input', token: entry.node.token, value: el.value })
  }
  el.addEventListener('compositionstart', () => { entry.composing = true })
  el.addEventListener('compositionend', () => { entry.composing = false; publish() })
  el.addEventListener('blur', () => { entry.composing = false; publish() })
  el.oninput = publish
}

function updateInput(el: Field, entry: Entry, w: Widget) {
  if (el instanceof HTMLInputElement) {
    const type = w.numeric ? 'number' : 'text'
    if (el.type !== type) el.type = type
    el.inputMode = w.numeric ? 'numeric' : 'text'
  }
  el.disabled = !!w.disabled
  el.placeholder = w.placeholder ?? ''
  attr(el, 'maxlength', w.maxLength == null ? undefined : String(w.maxLength))
  if (entry.composing) return
  const value = w.text ?? ''
  if (el.value !== value) {
    const start = el.selectionStart, end = el.selectionEnd, direction = el.selectionDirection
    el.value = value
    if (start !== null && end !== null && document.activeElement === el)
      el.setSelectionRange(start, end, direction ?? undefined)
  }
  entry.published = el.value
}

// The runtime has already resolved all layout. The platform keeps stable DOM
// identities across frames, including during editing and composition.
export function createWidgets(root: HTMLElement, drawing: Drawing, send: Send,
  asset: (name: string) => string, report: (message: string, retry?: () => void) => void, remote = false) {
  const entries = new Map<number, Entry>()
  const modal = document.createElement('dialog')
  const drag = createDrag(root, modal, send)
  modal.className = 'ui-modal'
  modal.oncancel = e => { e.preventDefault(); send({ kind: 'key', key: 'Escape' }) }
  function create(w: Widget): Entry {
    const el = document.createElement(w.kind === 'input' && w.multiline ? 'textarea' : tags[w.kind])
    el.className = 'ui-node'
    el.dataset.kind = w.kind
    el.dataset.token = String(w.token)
    const entry: Entry = { node: w, element: el }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) bindInput(el, entry, send)
    else if (el instanceof HTMLButtonElement) {
      el.type = 'button'
      el.onclick = () => { if (el.isConnected) send({ kind: 'button', token: w.token }) }
    } else if (w.kind === 'scene') entry.scene = createScene(el, drawing, send, w, remote)
    else if (w.kind === 'drag') el.onpointerdown = e => drag.start(e, entry.node)
    return entry
  }

  function loadImage(img: HTMLImageElement, src: string) {
    const url = asset(src)
    img.onerror = () => {
      if (img.isConnected) report('无法载入图片 ' + src, () => {
        if (img.isConnected && img.getAttribute('src') === url) img.src = url
      })
    }
    img.src = url
  }
  function update(entry: Entry, w: Widget, fresh: boolean) {
    const { element: el, node: old } = entry
    entry.node = w
    style(el, w)
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) updateInput(el, entry, w)
    else if (el instanceof HTMLImageElement) {
      el.alt = w.label ?? ''
      if (w.src && (fresh || old.src !== w.src)) loadImage(el, w.src)
      else if (!w.src) el.removeAttribute('src')
    } else if (el instanceof HTMLButtonElement) {
      el.disabled = !!w.disabled
      attr(el, 'aria-pressed', w.selected)
      el.title = w.label ?? ''
      if (fresh || old.icon !== w.icon || old.src !== w.src || old.iconFill !== w.iconFill ||
          old.iconSize !== w.iconSize || old.text !== w.text || old.pixelated !== w.pixelated) {
        el.replaceChildren()
        if (w.src) {
          const img = new Image()
          img.alt = ''
          img.width = img.height = w.iconSize ?? 20
          if (w.pixelated) img.style.imageRendering = 'pixelated'
          loadImage(img, w.src)
          el.append(img)
        } else if (w.icon) el.append(vector(w, true))
        if (w.text) {
          const text = document.createElement('span')
          text.textContent = w.text
          el.append(text)
        }
      }
    } else if (w.kind === 'path') {
      if (fresh || old.d !== w.d || old.fill !== w.fill || old.strokeWidth !== w.strokeWidth) {
        el.replaceChildren(vector(w, false))
      }
    } else if (w.kind === 'drag') {
      el.style.cursor = w.cursor ?? 'default'
      attr(el, 'aria-disabled', w.disabled)
    } else if (entry.scene) entry.scene.update(w)
    else if (w.kind === 'text') updateText(el, w, old, fresh)
  }

  function remove(token: number, entry: Entry) {
    entry.scene?.dispose()
    entry.element.remove()
    entries.delete(token)
  }

  // Individual translate composes with the transform owned by PDG1. Let the
  // browser update hit testing and accessibility in the same presentation.
  function patchMotion(patches:MotionPatch[]) {
    for (const {token,dx,dy,opacity} of patches) {
      const entry=entries.get(token)
      if (!entry) continue
      const style=entry.element.style
      style.translate=dx || dy ? dx+'px '+dy+'px' : ''
      if (opacity!==undefined) style.opacity=String(opacity)
    }
  }
  function patchDrag({tokens,dx,dy,paths}: DragPatch) {
    const transform = 'translate('+dx+'px,'+dy+'px)'
    for (const token of tokens) {
      const entry = entries.get(token)
      if (!entry) throw Error('Inactive drag layer')
      entry.element.style.transform = transform
    }
    for (const {token,d} of paths) {
      const entry = entries.get(token)
      const path = entry?.element.firstElementChild?.firstElementChild
      if (!entry || entry.node.kind!=='path' || !path) throw Error('Inactive connector')
      path.setAttribute('d',d)
      // Keep the presented path separate from the immutable committed frame.
      // The next render will then restore it even when a drag is cancelled.
      entry.node = {...entry.node,d}
    }
  }

  function render(frame: HostFrame) {
    drag.reconcile(frame)
    if (frame.scrollable || root.style.overflowY) {
      root.style.overflowY=frame.scrollable ? 'auto' : ''
      root.style.background=frame.scrollable ? frame.nodes[0]?.background ?? '' : ''
    }
    const next = new Map(frame.nodes.map(n => [n.token, n]))
    if (modal.open && !frame.modal) { modal.close(); modal.remove() }
    for (const [key, entry] of entries) {
      const w = next.get(key)
      if (w?.kind !== entry.node.kind || (w.kind === 'input' && !!w.multiline !== !!entry.node.multiline))
        remove(key, entry)
    }
    let baseIndex = 0, modalIndex = 0
    for (const w of frame.nodes) {
      const existing = entries.get(w.token)
      const entry = existing ?? create(w)
      if (!existing) entries.set(w.token, entry)
      update(entry, w, !existing)
      const layer = w.modal ? modal : root
      const before = layer.children[w.modal ? modalIndex++ : baseIndex++]
      if (before !== entry.element) layer.insertBefore(entry.element, before ?? null)
    }
    if (frame.modal) {
      const heading = frame.nodes.find(w => w.modal && w.kind === 'text' && w.text)
      attr(modal, 'aria-label', heading?.text || frame.title)
      modal.style.width = Math.min(root.clientWidth, window.innerWidth) + 'px'
      modal.style.height = Math.min(root.clientHeight, window.innerHeight) + 'px'
      if (!modal.open) {
        document.body.append(modal)
        modal.showModal()
        modal.querySelector<Field>('input:not(:disabled), textarea:not(:disabled)')?.focus()
      }
    }
  }
  return {
    render, patchDrag, patchMotion,
    refreshDensity() {
      for (const entry of entries.values()) entry.scene?.update(entry.node)
    },
    scene(token: number) { return entries.get(token)?.scene },
    dispose() {
      drag.cancel()
      modal.close()
      modal.remove()
      for (const [key, entry] of entries) remove(key, entry)
    }
  }
}
