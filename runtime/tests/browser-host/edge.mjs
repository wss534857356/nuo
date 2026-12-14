import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { startServer } from '../../scripts/serve.mjs'

const runtime = fileURLToPath(new URL('../../', import.meta.url))
export const launch = () => chromium.launch({
  ...(process.env.NUO_BROWSER || process.env.PAPER_BROWSER
    ? { executablePath: process.env.NUO_BROWSER || process.env.PAPER_BROWSER } : { channel: 'msedge' }),
  headless: true, args: ['--mute-audio']
})

export async function exercise(browser, app, tests, reportName = 'verification') {
  const out = resolve(runtime, 'build/unified/check-web', app)
  await mkdir(out, { recursive: true })
  const { server, url } = await startServer(0, app)
  const offlinePath = pathToFileURL(resolve(runtime, 'dist', app, 'index.html')).href
  const checks = []
  try {
    for (const { name, run, offline = false, touch = false, width = 1280, height = 800, dpr = 1 } of tests) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr,
        isMobile: touch, hasTouch: touch, offline })
      const errors = [], requests = [], shots = []
      page.setDefaultTimeout(7000)
      page.on('pageerror', e => errors.push(e.message))
      page.on('console', entry => {
        if (entry.type() === 'error' && !(name === 'retry' && entry.text().includes('503'))) errors.push(entry.text())
      })
      page.on('request', req => { if (/^https?:/.test(req.url())) requests.push(req.url()) })
      const id = value => page.getByTestId(value)
      const press = value => touch ? id(value).tap() : id(value).click()
      const point = (x, y) => touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y)
      const shot = async state => {
        const filename = name + '-' + state + '.png'
        // The browser's native tap feedback briefly overlays the previous control.
        if (touch) await page.waitForTimeout(350)
        await page.screenshot({ path: resolve(out, filename), fullPage: true, scale: 'css' })
        shots.push(filename)
      }
      const start = async () => {
        await page.goto(offline ? offlinePath : url)
        await page.locator('#app[data-ready=true]').waitFor()
        const usesScene = !!await page.locator('[data-kind="scene"]').count()
        if (usesScene) await page.waitForFunction(() =>
          [...document.querySelectorAll('[data-kind="scene"]')].every(view => view.querySelector('canvas')))
        assert.equal(await page.evaluate(() => typeof globalThis.CanvasKitInit === 'function'), usesScene)
        await page.evaluate(async () => {
          await document.fonts.ready
          await Promise.all(Array.from(document.images, image => image.decode()))
        })
        assert.equal(await page.locator('#failure').isVisible(), false)
        assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), 'horizontal overflow')
        if (!offline) {
          assert.equal(requests.filter(u => u.endsWith('/scene.wasm')).length, 1)
          for (const filename of ['canvaskit.js', 'canvaskit.wasm'])
            assert.equal(requests.filter(u => u.endsWith('/' + filename)).length, Number(usesScene), filename)
        }
      }
      try {
        const result = await run({ page, url, name, start, id, press, point, shot, touch })
        assert.deepEqual(errors, [])
        if (offline) assert.deepEqual(requests, [], 'offline HTML requested a remote resource')
        else assert.ok(requests.every(r => new URL(r).origin === new URL(url).origin))
        checks.push({ name, width, height, dpr, touch, offline, httpRequests: requests.length, shots, ...result })
        console.log(app + ' · ' + name + ' passed')
      } catch (error) {
        await shot('failure').catch(() => {})
        console.error(app, name, errors, (await page.locator('body').innerText().catch(() => '')).slice(0, 400))
        throw error
      } finally { await page.close() }
    }
    const result = { app, browser: browser.version(), checks }
    await writeFile(resolve(out, reportName + '.json'), JSON.stringify(result, null, 2) + '\n')
    return result
  } finally {
    await new Promise(ok => server.close(ok))
  }
}
