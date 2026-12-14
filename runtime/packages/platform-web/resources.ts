import type { CanvasKit, CanvasKitInitOptions } from 'canvaskit-wasm'
import { loadWasm } from '@paper/core'

declare global {
  var CanvasKitInit: (options: CanvasKitInitOptions) => Promise<CanvasKit>
  var paperFail: (cause: string) => void
}

async function binary(name: string, signal = AbortSignal.timeout(25000)) {
  const embedded = document.querySelector('[data-wasm="' + name + '"]')
  if (embedded) {
    const text = atob(embedded.textContent!.trim())
    const bytes = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
    return bytes.buffer
  }
  const result = await fetch(name, { signal })
  if (!result.ok) throw Error(name + ' · HTTP ' + result.status)
  return result.arrayBuffer()
}

export const layoutCore = () => binary('scene.wasm').then(loadWasm)

function loadScript(signal: AbortSignal): Promise<void> {
  if (typeof globalThis.CanvasKitInit === 'function') return Promise.resolve()
  const source = document.querySelector('script[data-module="canvaskit.js"]')
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.dataset.deferred = 'true'
    const remove = () => script.remove()
    const done = () => {
      remove()
      if (typeof globalThis.CanvasKitInit === 'function') resolve()
      else reject(Error('无法初始化 canvaskit.js'))
    }
    if (source) {
      // The single-file build carries raw, inert source until a scene mounts.
      script.textContent = source.textContent
      document.head.append(script)
      done()
    } else {
      script.onload = done
      script.onerror = () => { remove(); reject(Error('无法加载 canvaskit.js')) }
      signal.addEventListener('abort', () => { remove(); reject(signal.reason) }, { once: true })
      script.src = 'canvaskit.js'
      document.head.append(script)
    }
  })
}

async function initialize(signal: AbortSignal) {
  const [bytes] = await Promise.all([binary('canvaskit.wasm', signal), loadScript(signal)])
  signal.throwIfAborted()
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }))
  const stopped = new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  try { return await Promise.race([CanvasKitInit({ locateFile: () => url }), stopped]) }
  finally { URL.revokeObjectURL(url) }
}

// Per host: share one in-flight attempt across all views. A failed or
// cancelled attempt is never cached, nor can it overwrite a later one.
export function createDrawing() {
  let kit: CanvasKit | undefined
  let attempt: { controller: AbortController; ready: Promise<void> } | undefined
  return {
    get current() { return kit },
    get pending() { return !!attempt },
    load() {
      if (kit) return Promise.resolve()
      if (attempt) return attempt.ready
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(Error('画布资源加载超时')), 25000)
      const ready = initialize(controller.signal).then(result => {
        controller.signal.throwIfAborted()
        kit = result
      }).finally(() => {
        clearTimeout(timer)
        controller.abort()
        if (attempt?.controller === controller) attempt = undefined
      })
      attempt = { controller, ready }
      return ready
    },
    cancel() {
      attempt?.controller.abort()
      attempt = undefined
    },
  }
}
export type Drawing = ReturnType<typeof createDrawing>

export function assets() {
  const urls = new Map<string, string>()
  const types: Record<string, string> = {
    jpg: 'jpeg', jpeg: 'jpeg', svg: 'svg+xml', webp: 'webp', gif: 'gif', ico: 'x-icon', avif: 'avif'
  }
  for (const data of document.querySelectorAll<HTMLElement>('script[data-asset]')) {
    const name = data.dataset.asset!
    const type = types[name.split('.').at(-1)!.toLowerCase()] ?? 'png'
    urls.set(name, 'data:image/' + type + ';base64,' + data.textContent!.trim())
  }
  return (name: string) => urls.get(name) ?? 'assets/' + name.split('/').map(encodeURIComponent).join('/')
}
