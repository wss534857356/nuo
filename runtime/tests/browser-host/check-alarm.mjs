// Run separately. No clock substitution. Chromium's audio output stays muted.
import assert from 'node:assert/strict'
import { exercise, launch } from './edge.mjs'

async function alarm({ page, start, id, press, shot }) {
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect
    let analyser
    window.tone = { peak: 0, count: 0, onset: null }
    AudioNode.prototype.connect = function (dest, ...params) {
      if (dest !== this.context.destination) return connect.call(this, dest, ...params)
      if (!analyser) {
        analyser = this.context.createAnalyser()
        analyser.fftSize = 4096
        connect.call(analyser, dest)
        const wave = new Float32Array(analyser.fftSize)
        setInterval(() => {
          analyser.getFloatTimeDomainData(wave)
          const peak = wave.reduce((v, sample) => Math.max(v, Math.abs(sample)), 0)
          if (peak > .005 && window.tone.onset === null) window.tone.onset = Date.now()
          window.tone.peak = Math.max(peak, window.tone.peak)
        }, 22)
      }
      window.tone.count++
      return connect.call(this, analyser, ...params)
    }
  })
  await start()
  await press('settings')
  await id('minutes-focus').fill('1')
  await press('save-settings')
  await press('primary')
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('paper.tomato.v1')))
  const { deadline } = await state()
  assert.ok(Math.abs(deadline - Date.now() - 60000) < 3000)
  console.log('Real minute, deadline ' + new Date(deadline).toISOString())
  await id('ack').waitFor({ timeout: 69000 })
  const uiDelayMs = Date.now() - deadline
  await page.waitForFunction(() => window.tone.peak > .005, null, { timeout: 3500 })
  await shot('finished')
  // Sample beyond the end of the chime to catch accidental retriggers.
  await page.waitForTimeout(2100)
  const tone = await page.evaluate(() => window.tone)
  const saved = await state()
  const toneDelayMs = tone.onset - deadline
  assert.equal(saved.completed, 1)
  assert.equal(saved.status, 'finished')
  assert.equal(saved.focusMs, 60000)
  assert.equal(await id('digits').textContent(), '00:00')
  assert.equal(tone.count, 4)
  assert.ok(Math.abs(uiDelayMs) < 3000)
  assert.ok(Math.abs(toneDelayMs) < 3000)
  const result = { tone, deadline, completed: saved.completed, uiDelayMs, toneDelayMs }
  console.log(result)
  return result
}

const browser = await launch()
try { await exercise(browser, 'pomodoro', [{ name: 'alarm', run: alarm }], 'alarm') }
finally { await browser.close() }
