import type { AppMeta, Host, HostEvent } from '@nuo/runtime/host'
import { createAudio } from './audio.ts'
import { assets, createDrawing, layoutCore } from './resources.ts'
import { createWidgets } from './widgets.ts'

export async function createWebHost(events: (event: HostEvent) => void, meta: AppMeta): Promise<Host> {
  const core = await layoutCore()
  return {core, ...createPresenter(events,meta)}
}

// Main-thread services shared by both scheduling modes. In Worker mode
// neither the layout module nor CanvasKit is instantiated on this thread.
export function createPresenter(events:(event:HostEvent)=>void,meta:AppMeta,remote=false) {
  const root = document.getElementById('app')
  if (!root) throw Error('Missing #app')
  root.dataset.render=remote?'worker':'main'
  const drawing = createDrawing()
  const context = document.createElement('canvas').getContext('2d')
  if (!context) throw Error('浏览器不支持文本测量')
  const asset = assets()
  const audio = createAudio()
  // Storage keys belong to installed applications. Preserve existing saves across renames.
  const storage = meta.webStorageKey || meta.storageKey || 'paper.' + meta.id
  const abort = new AbortController()
  const { signal } = abort
  let mounted = false
  const send = (e: HostEvent) => { if (mounted && !signal.aborted) events(e) }
  document.title = meta.title
  if (meta.icon) {
    const icon = document.querySelector<HTMLLinkElement>('link[rel=icon]') ?? document.createElement('link')
    icon.rel = 'icon'
    icon.href = asset(meta.icon)
    if (!icon.isConnected) document.head.append(icon)
  }
  root.style.minWidth = meta.minWidth + 'px'
  root.style.minHeight = meta.minHeight + 'px'

  const notice = document.createElement('div')
  notice.className = 'ui-notice'
  notice.hidden = true
  notice.setAttribute('role', 'status')
  const sound = document.createElement('button')
  sound.className = 'ui-audio'
  sound.type = 'button'
  sound.textContent = '启用提示音'
  sound.hidden = true
  document.body.append(notice, sound)
  let noticeTimer = 0
  const report = (message: string, retry?: () => void) => {
    if (signal.aborted) return
    // A presentation failure already has a persistent, per-view retry control.
    for (const detail of document.querySelectorAll('.ui-retry > span')) {
      if (detail.textContent && message.endsWith(detail.textContent)) return
    }
    const empty = root.querySelector<HTMLElement>('[data-kind=scene]:not([data-revision])')
    if (!retry && empty) retry = () => send({ kind: 'retry', token: Number(empty.dataset.token) })
    window.clearTimeout(noticeTimer)
    notice.textContent = message
    notice.hidden = false
    if (retry) {
      const button = document.createElement('button')
      button.textContent = '重试'
      button.type = 'button'
      button.onclick = () => {
        notice.hidden = true
        notice.replaceChildren()
        retry()
      }
      notice.append(button)
    } else noticeTimer = window.setTimeout(() => { notice.hidden = true }, 4500)
  }
  const views = createWidgets(root, drawing, send, asset, report, remote)
  const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)')
  let movement=0
  const viewport = () => ({ width: root.clientWidth, height: root.clientHeight })
  let font = getComputedStyle(root).fontFamily
  const pageLanguage = () => root.closest('[lang]')?.getAttribute('lang') || ''
  let language = pageLanguage()
  let textEpoch = 0, sentEpoch = 0, textRatio = devicePixelRatio
  let segmenter: Intl.Segmenter | undefined
  // A render may precede the platform's density-change notification.
  function measurementEpoch() {
    if (textRatio !== devicePixelRatio) { textRatio = devicePixelRatio; textEpoch++ }
    return textEpoch
  }

  let animation = 0, last = viewport(), ratio = devicePixelRatio
  // A move between displays can change the raster scale without a resize.
  // Watch the current density and replace the query on each change.
  let resolution = matchMedia('(resolution: ' + ratio + 'dppx)')
  resolution.addEventListener('change', resize, { signal })
  function resize() {
    if (animation || signal.aborted) return
    animation = requestAnimationFrame(() => {
      animation = 0
      const size = viewport()
      const family = getComputedStyle(root!).fontFamily
      const lang = pageLanguage()
      if (family !== font || language !== lang) {
        font = family
        language = lang
        textEpoch++
      }
      if (ratio !== devicePixelRatio) {
        ratio = devicePixelRatio
        resolution.removeEventListener('change', resize)
        resolution = matchMedia('(resolution: ' + ratio + 'dppx)')
        resolution.addEventListener('change', resize, { signal })
        views.refreshDensity()
      }
      const epoch = measurementEpoch()
      if (size.width !== last.width || size.height !== last.height || epoch !== sentEpoch) {
        last = size
        sentEpoch = epoch
        send({ kind: 'resize', ...size })
      }
    })
  }
  function unlock() {
    audio.unlock()
    sound.hidden = !audio.needsGesture()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(root)
  // The selected font may change advances without changing the viewport.
  const fontChanged = () => { textEpoch++; resize() }
  document.fonts.addEventListener('loadingdone', fontChanged, { signal })
  document.fonts.addEventListener('loadingerror', fontChanged, { signal })
  const families = new MutationObserver(resize)
  for (const owner of [document.documentElement, document.body, root]) {
    families.observe(owner, { attributes: true, attributeFilter: ['class', 'style', 'lang'] })
  }
  window.addEventListener('resize', resize, { signal })
  window.addEventListener('click', unlock, { capture: true, signal })
  window.addEventListener('keydown', unlock, { capture: true, signal })
  window.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
    const key = e.key === ' ' ? 'Space' : e.key
    if (key !== 'Space' && key !== 'Enter' && key !== 'Escape') return
    if (e.target instanceof HTMLTextAreaElement && key !== 'Escape') return
    if (e.target instanceof HTMLInputElement) {
      if (key === 'Space') return
      if (!e.target.closest('dialog')) { e.target.blur(); e.preventDefault(); return }
    }
    if (key !== 'Escape' && e.target instanceof Element && e.target.closest('button, [contenteditable=true]')) return
    e.preventDefault()
    send({ kind: 'key', key })
  }, { signal })
  const wake = () => {
    if (ratio !== devicePixelRatio) resize()
    send({ kind: 'wake' })
  }
  window.addEventListener('focus', wake, { signal })
  window.addEventListener('pageshow', event => {
    if (event.persisted) { send({ kind: 'retry' }); resize() }
    wake()
  }, { signal })
  document.addEventListener('visibilitychange', wake, { signal })

  return {
    viewport, scene:views.scene, sceneBackdrops:true, widgetBackdrops:true,
    motion:{
      now:()=>performance.now(),
      reduced:()=>reduceMotion.matches,
      request:tick=>{movement=requestAnimationFrame(tick)},
      cancel:()=>cancelAnimationFrame(movement),
      patch:views.patchMotion,
    },
    fontFamily: () => font,
    textLocale: () => language || 'zh-CN',
    measure({ text = '', weight = 400, fontSize = 16 }) {
      context.font = weight + ' ' + fontSize + 'px ' + font
      return { width: Math.ceil(context.measureText(text).width), height: Math.ceil(fontSize * 1.3) }
    },
    measureRuns(texts, fontSize, weight) {
      context.font = weight + ' ' + fontSize + 'px ' + font
      return texts.map(text => context.measureText(text).width)
    },
    graphemes(text) {
      segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
      return Array.from(segmenter.segment(text), part => part.segment)
    },
    textEpoch: measurementEpoch,
    now: () => Date.now(),
    load: () => localStorage.getItem(storage) ?? '',
    save: value => localStorage.setItem(storage, value),
    ring() {
      audio.ring()
      sound.hidden = !audio.needsGesture()
    },
    scheduleBell(at) {
      audio.schedule(at)
      sound.hidden = !audio.needsGesture()
    },
    report,
    patchDrag: views.patchDrag,
    render(frame) {
      if (signal.aborted) return
      document.title = frame.title || meta.title
      views.render(frame)
      if (drawing.pending && !frame.nodes.some(n => n.kind === 'scene')) drawing.cancel()
      mounted = true
      if (root.dataset.ready !== 'true') root.dataset.ready = 'true'
    },
    sceneTimeoutMs: 30000,
    sceneMutations: true,
    preparePresent(token, data) {
      const scene = views.scene(token)
      if (!scene) throw Error('Inactive surface')
      return scene.prepare(data)
    },
    present(token, data) {
      const scene = views.scene(token)
      if (!scene) throw Error('Inactive surface')
      scene.present(data)
    },
    dispose() {
      if (signal.aborted) return
      abort.abort()
      observer.disconnect()
      families.disconnect()
      cancelAnimationFrame(animation)
      cancelAnimationFrame(movement)
      window.clearTimeout(noticeTimer)
      views.dispose()
      drawing.cancel()
      audio.close()
      notice.remove()
      sound.remove()
      delete root.dataset.ready
    }
  } satisfies Omit<Host,'core'> & {scene:typeof views.scene}
}
