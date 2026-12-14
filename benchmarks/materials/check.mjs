// Run after building Nuo Web flowboard. No changes to the app or its files.
// Uses the Playwright and CanvasKit versions already installed for runtime.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const runtime = fileURLToPath(new URL('../../runtime/', import.meta.url))
const requireRuntime = createRequire(join(runtime, 'package.json'))
const { chromium } = requireRuntime('playwright-core')
const initCanvasKit = requireRuntime('canvaskit-wasm')
const out = join(runtime, 'build', 'glass-research', 'check')
const file = join(runtime, 'dist', 'flowboard', 'index.html')
await mkdir(out, { recursive: true })

// Count changed RGB pixels, without conflating a compositor change with a filter change.
async function compareShots(captures) {
  const frames = {}
  const c = document.createElement('canvas')
  c.width = innerWidth
  c.height = innerHeight
  const ctx = c.getContext('2d', { willReadFrequently: true })
  for (const [key, b64] of Object.entries(captures)) {
    const img = new Image()
    img.src = 'data:image/png;base64,' + b64
    await img.decode()
    ctx.drawImage(img, 0, 0)
    frames[key] = ctx.getImageData(0, 0, c.width, c.height).data
  }
  function diff(a, b, where) {
    let changed = 0, area = 0
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      if (!where(x, y)) continue
      const p = (y * c.width + x) * 4
      for (let i = p; i < p + 3; i++) {
        if (frames[a][i] !== frames[b][i]) { changed++; break }
      }
      area++
    }
    return { area, changed }
  }
  const inside = (x, y) => x >= 332 && x < 788 && y >= 346 && y < 386
  const outside = (x, y) => !inside(x, y)
  const strip = (x, y) => x >= 448 && x < 675 && y >= 350 && y < 356
  return {
    noneVsGlassOutside: diff('none', 'glass', outside),
    zeroVsGlassInside: diff('zero', 'glass', inside),
    zeroVsGlassOutside: diff('zero', 'glass', outside),
    alongDrag: [0, 60, 120].map(dx => diff('dx' + dx, 'dx' + (dx + 60), strip)),
    restored: diff('glass', 'restored', inside)
  }
}

async function flowboard() {
  const sha256 = createHash('sha256').update(await readFile(file)).digest('hex')
  const browser = await chromium.launch({
    ...(process.env.NUO_BROWSER ? { executablePath: process.env.NUO_BROWSER } : { channel: 'msedge' }),
    headless: true, args: ['--mute-audio']
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1120, height: 720 }, deviceScaleFactor: 1, offline: true
    })
    const errors = [], shots = {}
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(10000)
    await page.goto(pathToFileURL(file).href)
    await page.locator('#app[data-ready=true]').waitFor()
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].map(i => i.decode()))
      const hint = document.querySelector('[data-testid=hint]')
      const icon = hint.previousElementSibling, box = icon.previousElementSibling
      if (icon.dataset.kind !== 'path' || box.dataset.kind !== 'box') throw Error('Hint structure changed')
      hint.dataset.probe = icon.dataset.probe = 'fg'
      box.dataset.probe = 'bg'
    })
    // The app reserves space for the hint, so lift its three siblings over the middle card.
    await page.addStyleTag({ content: `
      #app [data-probe] { translate: 0 -312px }
      #app [data-probe=bg] { background:rgb(255 255 255 / 62%) !important; border-color:rgb(150 178 168 / 50%) !important }
      #app [data-testid=hint] { color:#102d2a !important; font-weight:600 !important }
      html[data-test=zero] [data-probe=bg] { backdrop-filter:blur(0px) saturate(1) }
      html[data-test=glass] [data-probe=bg] { backdrop-filter:blur(12px) saturate(1.2) }
    ` })
    const frame = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
    async function shot(name) {
      await frame()
      shots[name] = (await page.screenshot({ path: join(out, name + '.png') })).toString('base64')
    }
    const plate = page.locator('[data-probe=bg]')
    assert.deepEqual(await plate.boundingBox(), { x: 332, y: 346, width: 456, height: 40 })
    const card = page.getByTestId('card-c')
    const origin = await card.boundingBox()
    const hint = await page.getByTestId('hint').boundingBox()
    for (const name of ['none', 'zero', 'glass']) {
      await page.evaluate(value => { document.documentElement.dataset.test = value }, name)
      await shot(name)
      if (name !== 'none') {
        await page.screenshot({ path: join(out, 'board-' + name + '.png'), clip: { x: 294, y: 300, width: 532, height: 132 } })
      }
    }
    assert.match(await plate.evaluate(el => getComputedStyle(el).backdropFilter), /blur\(12px\)/)
    await page.mouse.move(560, 366)
    await page.mouse.down()
    await frame()
    const samples = []
    for (const dx of [0, 60, 120, 180]) {
      await page.mouse.move(560 + dx, 366, { steps: 3 })
      await shot('dx' + dx)
      const x = (await card.boundingBox()).x
      const hit = await page.evaluate(x => document.elementFromPoint(x, 366)?.dataset.testid, 560 + dx)
      const transform = await card.evaluate(el => el.style.transform)
      assert(Math.abs(x - origin.x - dx) < 0.05)
      assert.deepEqual(await page.getByTestId('hint').boundingBox(), hint)
      assert.equal(hit, 'card-c')
      if (dx) assert.match(transform, /translate/)
      samples.push({ dx, x, hit, transform })
    }
    await page.mouse.up()
    await frame()
    assert(Math.abs((await card.boundingBox()).x - origin.x - 180) < 0.05)
    await page.getByTestId('undo').click()
    await page.mouse.move(40, 40)
    await shot('restored')
    assert.deepEqual(await card.boundingBox(), origin)
    assert.deepEqual(errors, [])
    const comparison = await page.evaluate(compareShots, shots)
    assert(comparison.zeroVsGlassInside.changed > 0)
    assert.equal(comparison.zeroVsGlassOutside.changed, 0)
    assert(comparison.alongDrag.every(d => d.changed > 0))
    assert.equal(comparison.restored.changed, 0)
    return { browser: browser.version(), sha256, samples, comparison }
  } finally { await browser.close() }
}

// Isolate the backdrop operation on a CPU surface, without adding a new RSC2 primitive.
async function dirtyPixels() {
  const K = await initCanvasKit()
  const width = 320, height = 164
  const bounds = K.XYWHRect(40, 22, 240, 120)
  const field = K.RRectXY(bounds, 24, 24)
  const foreground = [0, 125, 92, 255]
  function draw(x, sigma) {
    const surface = K.MakeSurface(width, height), canvas = surface.getCanvas()
    const paint = new K.Paint()
    const blur = sigma ? K.ImageFilter.MakeBlur(sigma, sigma, K.TileMode.Mirror, null) : null
    try {
      canvas.clear(K.WHITE)
      paint.setColor(K.BLACK)
      canvas.drawRect(K.XYWHRect(x, 0, 18, height), paint)
      canvas.save()
      canvas.clipRRect(field, K.ClipOp.Intersect, true)
      if (blur) {
        canvas.saveLayer(undefined, bounds, blur, 0, K.TileMode.Mirror)
        canvas.restore()
      }
      paint.setColor(K.Color(0, 125, 92, 1))
      canvas.drawRect(K.XYWHRect(145, 74, 30, 16), paint)
      canvas.restore()
      surface.flush()
      const img = surface.makeImageSnapshot()
      try {
        const bytes = img.readPixels(0, 0, {
          colorType: K.ColorType.RGBA_8888, alphaType: K.AlphaType.Unpremul,
          colorSpace: K.ColorSpace.SRGB, width, height
        })
        assert(bytes)
        return new Uint8Array(bytes)
      } finally { img.delete() }
    } finally { blur?.delete(); paint.delete(); surface.dispose() }
  }
  const result = []
  for (const sigma of [0, 4, 8, 12, 16]) {
    const a = draw(132, sigma), b = draw(156, sigma)
    let changed = 0, outsideBox = 0, outside3Sigma = 0
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4
      if (x >= 145 && x < 175 && y >= 74 && y < 90) {
        assert.deepEqual(Array.from(a.subarray(p, p + 4)), foreground)
        assert.deepEqual(Array.from(b.subarray(p, p + 4)), foreground)
      }
      if (a[p] === b[p] && a[p + 1] === b[p + 1] && a[p + 2] === b[p + 2] && a[p + 3] === b[p + 3]) continue
      changed++
      if (x < 132 || x >= 174) outsideBox++
      if (x < 132 - 3 * sigma || x >= 174 + 3 * sigma) outside3Sigma++
    }
    assert.equal(outsideBox > 0, sigma > 0)
    result.push({ sigma, changed, outsideBox, outside3Sigma })
  }
  return result
}

const result = { flowboard: await flowboard(), canvasKit: await dirtyPixels() }
await writeFile(join(out, 'results.json'), JSON.stringify(result, null, 2) + '\n')
console.log(result.flowboard.comparison)
console.table(result.canvasKit)
console.log('Recorded in', out)
