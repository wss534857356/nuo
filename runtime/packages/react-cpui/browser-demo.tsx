import { renderToCanvas, type Bindings } from './web.ts'
import type { ComponentType } from 'react'

declare const wasm_bindgen: Bindings & ((args: { module_or_path: Uint8Array }) => Promise<void>)

const status = document.querySelector('#status')!
const canvas = document.querySelector('canvas')!
const probe = new URLSearchParams(location.search).has('probe')
const diagnostics = { events: [] as unknown[], commit: {} }
if (probe) Object.assign(window, { diagnostics })

function fail(error: unknown) {
  console.error(error)
  document.body.dataset.state = 'error'
  status.textContent = String(error)
}

export async function start(Demo: ComponentType, Gallery?: ComponentType) {
  if (!Gallery) document.querySelector('nav')?.remove()
  const source = document.getElementById('wasm')!
  const bytes = Uint8Array.from(atob(source.textContent!), c => c.charCodeAt(0))
  source.remove()
  await wasm_bindgen({ module_or_path: bytes })
  function screen() {
    const gallery = Gallery && location.hash !== '#planner'
    for (const link of Array.from(document.querySelectorAll('nav a'))) {
      link.setAttribute('aria-current', String(link.getAttribute('href') === (gallery ? '#gallery' : '#planner')))
    }
    return gallery && Gallery ? <Gallery /> : <Demo />
  }
  const root = renderToCanvas(screen(), wasm_bindgen, canvas, {
    onError: fail,
    onCommit(frame) {
      if (probe) diagnostics.commit = frame
      status.textContent = 'CPUI 0.4 · WebAssembly'
      document.body.dataset.state = 'ready'
    },
    onEvent(batch) { if (probe) diagnostics.events.push(batch) },
  })
  if (Gallery) window.addEventListener('hashchange', () => root.render(screen()))
}
window.addEventListener('error', e => fail(e.error ?? e.message))
window.addEventListener('unhandledrejection', e => fail(e.reason))
