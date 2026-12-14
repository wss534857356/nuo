import assert from 'node:assert/strict'
import { flowboard } from './flowboard.mjs'
import { typography } from './typography.mjs'
import { exercise, launch } from './edge.mjs'

const frames = page => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))))
const selected = locator => locator.evaluate(el => el === document.activeElement)
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('paper.tomato.v1')))
async function compose(page, field, text) {
  const cdp = await page.context().newCDPSession(page)
  await field.focus()
  await field.selectText()
  await cdp.send('Input.imeSetComposition', { text: 'huiyi', selectionStart: 5, selectionEnd: 5 })
  await cdp.send('Input.insertText', { text })
  await cdp.detach()
  assert.equal(await field.inputValue(), text)
}

async function counter({ start, page, press, id, shot }) {
  await start()
  const count = () => id('count').textContent()
  assert.equal(await count(), '0')
  assert.equal(await page.locator('canvas').count(), 0)
  await shot('first')
  await press('plus')
  await id('plus').press('Space')
  assert.equal(await count(), '2')
  await page.getByRole('button', { name: '减一' }).press('Enter')
  assert.equal(await count(), '1')
  await press('clear')
  await press('minus')
  assert.equal(await count(), '-1')
  await shot('negative')
  await press('clear')
  assert.equal(await count(), '0')
  return { counts: [0, 2, 1, -1, 0] }
}

// Read CanvasKit's pixels, not the invisible accessibility hit regions.
const mint = [164, 218, 196, 255], orange = [255, 181, 100, 255]
const at = (board, x) => board.locator('[data-node="9"][data-x="' + x + '"]').waitFor()
const stamp = (board, key) => board.getAttribute('data-' + key)
const color = (board, x, y) => board.locator('canvas').evaluate((canvas, [x, y]) =>
  [...canvas.getContext('2d').getImageData(Math.floor(x / 80 * canvas.width), Math.floor(y / 40 * canvas.height), 1, 1).data],
  [x, y])
async function coords(board, x, y) {
  const b = await board.locator('canvas').boundingBox()
  return [b.x + x * b.width / 80, b.y + y * b.height / 40]
}

async function whiteboard({ start, page, id, shot, press, point, touch }) {
  await start()
  const main = id('main-board'), side = id('side-board')
  const tap = async (board, x) => point(...await coords(board, x, 15))
  const action = main.getByRole('button', { name: '移动橙色方块' })
  const title = page.getByRole('textbox', { name: '标题' })
  await at(main, 10)
  assert.deepEqual(await color(main, 15, 15), orange)
  await shot('first')
  const rev = await stamp(main, 'revision')
  await compose(page, title, '会议草图')
  await title.press('Enter')
  await frames(page)
  assert.equal(await stamp(main, 'revision'), rev, 'title edit resubmitted the scene')
  await page.mouse.move(...await coords(main, 5, 5))
  await page.mouse.down()
  await page.mouse.move(...await coords(main, 15, 15))
  await page.mouse.up()
  await frames(page)
  assert.equal(await stamp(main, 'revision'), rev, 'press crossed from node 7 to node 9')
  await tap(main, 15)
  await at(main, 60)
  assert.deepEqual(await color(main, 15, 15), mint)
  assert.deepEqual(await color(main, 65, 15), orange)
  await shot('moved')
  const moved = await stamp(main, 'revision')
  await tap(main, 15)
  await frames(page)
  assert.equal(await stamp(main, 'revision'), moved, 'node 7 has no action')
  await press('reset')
  await at(main, 10)
  assert.equal(await title.inputValue(), '会议草图')

  await id('reset').focus()
  await page.keyboard.press('Tab')
  assert.ok(await selected(action))
  await page.keyboard.press('Space')
  await at(main, 60)
  assert.ok(await selected(action), 'lost focus across a frame swap')
  await page.keyboard.press('Enter')
  await at(main, 10)
  await action.evaluate(el => el.click())
  await at(main, 60)
  await press('reset')
  await at(main, 10)

  await press('toggle')
  await at(side, 10)
  const oldView = await stamp(side, 'view')
  assert.notEqual(await stamp(main, 'view'), oldView)
  await tap(side, 15)
  await at(side, 60)
  assert.deepEqual(await color(main, 15, 15), orange)
  assert.deepEqual(await color(side, 15, 15), mint)
  await shot('dual')
  const cycles = touch ? 2 : 10 // desktop exceeds the eight native view slots
  for (let i = 0; i < cycles; i++) {
    await press('toggle')
    await side.waitFor({ state: 'detached' })
    await press('toggle')
    await at(side, 60)
  }
  assert.notEqual(await stamp(side, 'view'), oldView)
  await press('reset')
  await at(side, 10)
  await press('toggle')
  await side.waitFor({ state: 'detached' })
  await page.setViewportSize(touch ? { width: 340, height: 700 } : { width: 840, height: 650 })
  await frames(page)
  assert.ok(await main.locator('canvas').evaluate(el =>
    Math.abs(el.width - el.getBoundingClientRect().width * devicePixelRatio) <= 1))
  const session = await stamp(main, 'session')
  await page.mouse.move(...await coords(main, 15, 15))
  await page.mouse.down()
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await main.locator('canvas').waitFor()
  await page.waitForFunction(old => document.querySelector('[data-testid=main-board]').dataset.session !== old, session)
  await page.mouse.up()
  await frames(page)
  assert.deepEqual(await color(main, 15, 15), orange)
  await tap(main, 15)
  await at(main, 60)
  assert.equal(await title.inputValue(), '会议草图')
  assert.equal(await page.locator('.ui-retry').count(), 0)
  return { title: await title.inputValue(), colors: [orange, mint], cycles, keyboard: ['Tab', 'Space', 'Enter'],
    accessibleInvoke: true, stalePointerCancelled: true, crossNodeCancelled: true }
}

async function pomodoro({ start, page, id, shot, press }) {
  // Only the wall clock advances. Timers, input, rendering and storage are real.
  await page.addInitScript(() => {
    let now = Number(sessionStorage.getItem('test.now') || new Date(2026, 8, 9, 9).getTime())
    Date.now = () => now
    window.jump = ms => {
      now += ms
      sessionStorage.setItem('test.now', String(now))
      dispatchEvent(new Event('focus'))
    }
    window.notes = 0
    const original = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (...args) {
      window.notes++
      return original.apply(this, args)
    }
  })
  const jump = ms => page.evaluate(ms => window.jump(ms), ms)
  const time = text => page.waitForFunction(value =>
    document.querySelector('[data-testid=digits]')?.textContent === value, text)
  const art = async () => {
    await frames(page)
    return id('mascot').locator('canvas').evaluate(c => {
      if (c.width !== 40 || c.height !== 40) throw Error('Expected a 40×40 pixel-art canvas')
      const bytes = c.getContext('2d').getImageData(0, 0, 40, 40).data
      return bytes.reduce((acc, n) => Math.imul(acc ^ n, 16777619) >>> 0, 2166136261)
    })
  }
  await start()
  await time('25:00')
  const idle = await art()
  assert.equal(await id('landscape').evaluate(image => image.naturalWidth), 640)
  await shot('first')
  await press('short')
  await time('05:00')
  const rest = await art()
  await press('long')
  await time('15:00')
  await press('skip')
  await time('25:00')
  await press('settings')
  const focus = page.getByRole('spinbutton', { name: '专注分钟' })
  assert.ok(await selected(focus))
  await focus.fill('0')
  assert.ok(await id('save-settings').isDisabled())
  await focus.fill('1')
  await id('minutes-short').fill('2')
  await id('minutes-long').fill('3')
  await shot('settings')
  await press('save-settings')
  await time('01:00')
  await press('settings')
  await focus.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  await press('mute')
  assert.equal((await saved(page)).muted, true)
  await compose(page, id('task'), '会议草图')
  await id('task').press('Enter')
  await page.keyboard.press('Space')
  await jump(12500)
  await time('00:48')
  const reading = await art()
  await shot('running')
  await press('primary')
  await jump(90000)
  await time('00:48')
  assert.equal((await saved(page)).status, 'paused')
  await page.reload()
  await time('00:48')
  assert.equal(await id('task').inputValue(), '会议草图')
  await press('primary')
  await jump(11500)
  await page.reload()
  await time('00:36')
  await press('reset')
  assert.equal((await saved(page)).completed, 0)
  await press('primary')
  await press('skip')
  await time('02:00')
  assert.equal((await saved(page)).completed, 0)
  await press('focus')
  let happy
  for (let i = 1; i <= 4; i++) {
    await press('primary')
    await jump(60000)
    await time('00:00')
    await id('ack').waitFor()
    assert.equal((await saved(page)).completed, i)
    assert.equal(await page.evaluate(() => window.notes), 0, 'muted timer emitted audio')
    if (i === 1) {
      happy = await art()
      await shot('finished')
      await page.reload()
      await time('00:00')
      assert.equal((await saved(page)).completed, 1)
    }
    if (i < 4) {
      await press('ack')
      await time('02:00')
      await press('primary')
      if (i === 1) await shot('rest')
      await jump(120000)
      await time('00:00')
      await press('ack')
      await time('01:00')
    }
  }
  assert.equal(new Set([idle, rest, reading, happy]).size, 4, 'all four sprite poses must render distinctly')
  await press('primary')
  await time('03:00')
  assert.equal((await saved(page)).mode, 'long')
  await press('today')
  assert.equal(await id('total').textContent(), '4')
  assert.match(await id('total-minutes').textContent(), /4 分钟/)
  await shot('today')
  await press('close-dialog')
  await jump(180000)
  await time('00:00')
  await press('primary')
  await time('01:00')
  assert.equal((await saved(page)).cycle, 0)
  await press('reset')
  await press('mute')
  const state = await saved(page)
  assert.equal(state.muted, false)
  assert.equal(state.focusMs, 240000)
  return { task: state.task, completed: state.completed, focusMs: state.focusMs, cycle: state.cycle,
    poses: { idle, rest, reading, happy }, pausedRestore: '00:48', runningRestore: '00:36', mutedNotes: 0 }
}

async function interrupted({ page, start, press }) {
  await page.addInitScript(() => {
    window.tones = []
    const original = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (when) {
      window.audio = this.context
      window.tones.push(when - this.context.currentTime)
      return original.call(this, when)
    }
  })
  await start()
  await press('primary')
  await page.waitForFunction(() => window.tones.length === 4)
  const state = await saved(page)
  await page.evaluate(async deadline => {
    await window.audio.suspend()
    Date.now = () => deadline + 200
    dispatchEvent(new Event('focus'))
  }, state.deadline)
  await page.getByTestId('ack').waitFor()
  await page.evaluate(() => window.audio.resume())
  await page.waitForFunction(() => window.tones.length === 8)
  await page.evaluate(async () => { await window.audio.suspend(); await window.audio.resume() })
  await frames(page)
  const tones = await page.evaluate(() => window.tones)
  assert.ok(tones[0] > 1400 && tones[4] >= 0 && tones[4] < .1)
  assert.equal(tones.length, 8)
  return { initialDelay: tones[0], resumeDelay: tones[4], noDuplicate: true }
}

async function retry({ url, page, id, shot }) {
  let attempts = 0
  await page.route('**/scene.wasm', route => ++attempts === 1
    ? route.fulfill({ status: 503, body: 'temporarily unavailable' }) : route.continue())
  await page.goto(url)
  await page.locator('#failure').waitFor()
  await shot('resource')
  await page.locator('#failure button').click()
  const board = id('main-board')
  await at(board, 10)
  assert.equal(attempts, 2)
  assert.equal(await page.locator('#failure').isVisible(), false)
  // Reject exactly one candidate after a real successful presentation.
  await page.evaluate(() => {
    const create = document.createElement
    document.createElement = function (tag, ...args) {
      if (tag === 'canvas') {
        document.createElement = create
        throw Error('temporary canvas allocation failure')
      }
      return create.call(this, tag, ...args)
    }
  })
  const session = await stamp(board, 'session')
  await board.getByRole('button', { name: '移动橙色方块' }).press('Enter')
  const button = board.getByRole('button', { name: '重试' })
  await button.waitFor()
  assert.deepEqual(await color(board, 15, 15), orange)
  await shot('frame')
  await button.click()
  await at(board, 60)
  assert.notEqual(await stamp(board, 'session'), session)
  assert.deepEqual(await color(board, 15, 15), mint)
  assert.equal(await button.count(), 0)
  await shot('recovered')
  return { wasmAttempts: attempts, frameRecovered: true }
}

function cases(run) {
  return [
    { name: 'desktop', run },
    { name: 'offline', run, offline: true, width: 1000, height: 760, dpr: 1.5 },
    { name: 'phone', run, touch: true, width: 390, height: 844, dpr: 2 },
  ]
}
const browser = await launch()
try {
  const results = await Promise.allSettled([
    exercise(browser, 'flowboard', cases(flowboard)),
    exercise(browser, 'counter', cases(counter)),
    exercise(browser, 'whiteboard', [...cases(whiteboard), { name: 'retry', run: retry }]),
    exercise(browser, 'pomodoro', [...cases(pomodoro), { name: 'interrupted', run: interrupted }]),
  ])
  const failures = results.filter(r => r.status === 'rejected').map(r => r.reason)
  if (failures.length) throw new AggregateError(failures, 'Web host acceptance failed')
  await exercise(browser,'typography',cases(typography))
} finally { await browser.close() }
