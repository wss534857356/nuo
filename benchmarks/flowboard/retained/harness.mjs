import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { readFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const dir = dirname(fileURLToPath(import.meta.url))
export const desktop = { width: 1140, height: 740 }
export const portrait = { width: 390, height: 844 }
export const settle = page => page.evaluate(() =>
  new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))))

const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css',
  '.png':'image/png', '.wasm':'application/wasm' }
const names = ['index.html','host.js','app.js','scene.wasm','style.css','assets/mark.png']
const hash = data => createHash('sha256').update(data).digest('hex')

export async function packages(targets, recorded = false) {
  const reference = JSON.parse(await readFile(join(dir, 'results/2026-12-14T06-49-43-362Z/environment.json')))
  const files = new Map(), builds = {}
  for (const target of targets) {
    const manifest = {}
    for (const name of names) {
      const before = reference.builds.before.manifest[name]
      const expected = reference.builds[target].manifest[name]
      const bytes = target === 'before' || (recorded && expected === before)
        ? await readFile(join(dir, 'baseline', name))
        : recorded ? gunzipSync(await readFile(join(dir, 'recorded', name + '.gz')))
        : await readFile(join(dir, '../../../runtime/dist/flowboard/web', name))
      manifest[name] = hash(bytes)
      if (target === 'before' || recorded) assert.equal(manifest[name], expected, 'snapshot changed: ' + name)
      files.set('/' + target + '/' + (name === 'index.html' ? '' : name),
        { bytes, type: types[extname(name)] })
    }
    const module = new WebAssembly.Module(files.get('/' + target + '/scene.wasm').bytes)
    const symbols = WebAssembly.Module.exports(module).map(entry => entry.name)
    assert.ok(symbols.includes('pui_layout'))
    for (const fn of ['pdg_begin', 'pdg_move', 'pdg_end']) {
      assert.equal(symbols.includes(fn), target === 'after', target + ' export ' + fn)
    }
    builds[target] = { manifest, symbols }
  }
  const oracle = hash(await readFile(join(dir, 'reference.ts')))
  assert.equal(oracle, reference.oracle)
  return { files, builds, oracle }
}

export async function start(targets) {
  const { files, builds, oracle } = await packages(targets, process.argv.includes('--recorded'))
  const server = createServer((req, res) => {
    const item = files.get(req.url)
    if (!item) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': item.type, 'cache-control': 'no-store' }).end(item.bytes)
  })
  const browser = await chromium.launch({ headless: true, args: ['--mute-audio'],
    ...(process.env.PAPER_BROWSER ? { executablePath: process.env.PAPER_BROWSER } : { channel: 'msedge' }) })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const base = 'http://127.0.0.1:' + server.address().port
  return {
    builds, version: browser.version(), oracle,
    async open(target, viewport, instrument = false) {
      const touch = viewport.height > viewport.width
      const page = await browser.newPage({ viewport, deviceScaleFactor: touch ? 2 : 1,
        isMobile: touch, hasTouch: touch, serviceWorkers: 'block' })
      const errors = []
      page.setDefaultTimeout(4500)
      page.on('pageerror', e => errors.push(e.message))
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
      page.on('response', r => { if (!r.ok() || !r.url().startsWith(base + '/')) errors.push(r.url()) })
      if (instrument) await page.addInitScript(countWasm)
      await page.goto(base + '/' + target + '/')
      await page.getByTestId('card-c').waitFor()
      await page.evaluate(() => document.fonts.ready)
      await settle(page)
      return { page, async close() {
        const alerts = await page.locator('#failure:visible,.ui-notice:visible').allTextContents()
        await page.close()
        assert.deepEqual([...errors,...alerts], [])
      } }
    },
    async close() {
      await browser.close()
      await new Promise(resolve => server.close(resolve))
    },
  }
}

// Functional runs only. Keep the original Wasm instance and each underlying
// function, counting calls via its getter. Timed runs never install this hook.
export function countWasm() {
  const counts = window.callCounts = { pui_layout:0, pdg_begin:0, pdg_move:0, pdg_end:0, inputs:0 }
  const get = Object.getOwnPropertyDescriptor(WebAssembly.Instance.prototype, 'exports').get
  Object.defineProperty(WebAssembly.Instance.prototype, 'exports', {
    configurable: true,
    get() {
      const api = get.call(this)
      if (!api.pui_layout) return api
      const wrapped = { ...api }
      for (const name of Object.keys(counts)) {
        if (typeof api[name] === 'function') wrapped[name] = (...args) => {
          counts[name]++
          return api[name](...args)
        }
      }
      Object.defineProperty(this, 'exports', { value: wrapped })
      return wrapped
    }
  })
  document.addEventListener('pointermove', e => {
    if (e.buttons & 1) counts.inputs++
  }, true)
}
