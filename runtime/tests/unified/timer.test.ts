import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createClock, type ClockHost } from '../../../example/react/pomodoro/clock.ts'
import { nextMode, restore, step, type Action, type State } from '../../../example/react/pomodoro/model.ts'

const minute = 60_000
const start = new Date(2026, 11, 14, 9, 0).getTime()
const initial = () => restore('', start)
const toggle = (s: State, now: number) => step(s, { type: 'toggle' }, now)
const tick = (s: State, now: number) => step(s, { type: 'tick' }, now)
const reload = (s: State, now: number) => restore(JSON.stringify(s), now)

test('timer | independent defaults, Unicode task, mute and JSON roundtrip', () => {
  const s = initial()
  assert.equal(s.mode, 'focus')
  assert.equal(s.status, 'idle')
  assert.equal(s.remainingMs, 25 * minute)
  assert.deepEqual(s.minutes, { focus: 25, short: 5, long: 15 })
  assert.equal(s.deadline, null)
  assert.equal(s.task, '')
  assert.equal(s.muted, false)
  const task = '会议纪要'.repeat(19) + '🍅'.repeat(4)
  const edited = step(s, { type: 'task', task: task + '过长' }, start)
  assert.equal(edited.task, task)
  const saved = step(edited, { type: 'mute' }, start)
  assert.equal(saved.muted, true)
  assert.deepEqual(reload(saved, start), saved)
  assert.deepEqual(s, initial())
  assert.equal(step(saved, { type: 'task', task: '' }, start).task, '')
})

test('timer | pause preserves milliseconds even across reload, continue gets a new deadline', () => {
  const active = toggle(initial(), start)
  assert.equal(active.deadline, start + 25 * minute)
  const later = tick(reload(active, start + 1300), start + 1300)
  assert.equal(later.remainingMs, 25 * minute - 1300)
  assert.equal(tick(later, start + 500), later)
  const paused = toggle(later, start + 61_337)
  assert.equal(paused.status, 'paused')
  assert.equal(paused.remainingMs, 25 * minute - 61_337)
  assert.equal(paused.deadline, null)
  const resumeTime = start + 90 * minute
  assert.deepEqual(tick(reload(paused, resumeTime), resumeTime), paused)
  const resumed = toggle(paused, resumeTime)
  const end = resumeTime + paused.remainingMs
  assert.equal(resumed.deadline, end)
  assert.equal(tick(resumed, end - 1).remainingMs, 1)
  const done = tick(resumed, end)
  assert.equal(done.status, 'finished')
  assert.equal(done.remainingMs, 0)
  assert.equal(done.deadline, null)
  assert.equal(done.focusMs, 25 * minute)
})

test('timer | delayed first tick settles one stage, saved completion cannot ring twice', () => {
  const active = toggle(initial(), start)
  const wake = start + 6 * 60 * minute
  const pending = reload(active, wake)
  assert.equal(pending.status, 'running')
  const done = tick(pending, wake)
  assert.equal(done.status, 'finished')
  assert.equal(done.mode, 'focus')
  assert.equal(done.completed, 1)
  assert.equal(done.cycle, 1)
  assert.equal(tick(done, wake + minute), done)
  const restored = reload(done, wake + minute)
  assert.deepEqual(tick(restored, wake + minute), done)
  const idle = step(restored, { type: 'ack' }, wake)
  assert.equal(idle.mode, 'short')
  assert.equal(idle.status, 'idle')
  assert.equal(idle.remainingMs, 5 * minute)
  assert.equal(step(idle, { type: 'ack' }, wake), idle)
  assert.deepEqual(toggle(done, wake), toggle(idle, wake))
})

test('timer | only four real completed focuses unlock a long break', () => {
  let s = initial()
  let now = start
  for (let i = 1; i <= 4; i++) {
    if (i === 4) {
      s = step(toggle(s, now), { type: 'skip' }, ++now)
      assert.equal(s.mode, 'short')
      assert.equal(s.cycle, 3)
      s = step(s, { type: 'skip' }, now)
    }
    s = tick(toggle(s, now), now += 25 * minute)
    assert.equal(s.cycle, i)
    assert.equal(nextMode(s), i === 4 ? 'long' : 'short')
    s = toggle(s, now)
    assert.equal(s.status, 'running')
    assert.equal(s.remainingMs, (i === 4 ? 15 : 5) * minute)
    s = tick(s, now += s.remainingMs)
    assert.equal(s.completed, i)
    assert.equal(s.focusMs, i * 25 * minute)
    s = step(s, { type: 'ack' }, now)
    assert.equal(s.mode, 'focus')
    assert.equal(s.cycle, i)
  }
  assert.equal(toggle(reload(s, now), now).cycle, 0)
  assert.equal(s.completed, 4)
})

test('timer | manual mode, reset and skips abandon unfinished work', () => {
  const running = toggle(initial(), start)
  const before = running.deadline! - 1
  assert.deepEqual(step(running, { type: 'reset' }, before), initial())
  assert.deepEqual(step(running, { type: 'mode', mode: 'focus' }, before), initial())
  const short = step(running, { type: 'skip' }, before)
  assert.equal(short.status, 'idle')
  assert.equal(short.mode, 'short')
  const long = step(short, { type: 'mode', mode: 'long' }, before)
  assert.equal(long.remainingMs, 15 * minute)
  assert.deepEqual(step(long, { type: 'skip' }, before), initial())
})

test('timer | reaching the deadline wins over a stale control press', () => {
  const s = toggle(initial(), start)
  const actions: Action[] = [
    { type: 'toggle' }, { type: 'reset' }, { type: 'ack' }, { type: 'skip' },
    { type: 'mode', mode: 'long' },
  ]
  for (const action of actions) {
    assert.deepEqual(step(s, action, s.deadline!), tick(s, s.deadline!), action.type)
  }
  const muted = step(s, { type: 'mute' }, s.deadline!)
  assert.equal(muted.muted, true)
  assert.equal(muted.completed, 1)
  const settings = step(s, { type: 'settings', minutes: { focus: 3, short: 5, long: 15 } }, s.deadline!)
  assert.equal(settings.status, 'finished')
  assert.equal(settings.focusMs, 25 * minute)
  assert.equal(settings.minutes.focus, 3)
})

test('timer | settings validate as a unit and only reset the affected stage', () => {
  const active = toggle(initial(), start)
  for (const change of [{ focus: 121 }, { short: 0 }, { long: 61 }, { focus: 1.5 }, { short: NaN }]) {
    const minutes = { ...active.minutes, ...change }
    assert.equal(step(active, { type: 'settings', minutes }, start), active)
  }
  const minutes = { focus: 25, short: 1, long: 60 }
  const edited = step(active, { type: 'settings', minutes }, start + 400)
  assert.equal(edited.deadline, active.deadline)
  assert.equal(edited.remainingMs, active.remainingMs - 400)
  minutes.focus = 120
  assert.equal(edited.minutes.focus, 25)
  const reset = step(edited, { type: 'settings', minutes }, start + 500)
  assert.equal(reset.status, 'idle')
  assert.equal(reset.remainingMs, 120 * minute)
  const paused = toggle(active, start + 3000)
  assert.deepEqual(step(paused, { type: 'settings', minutes }, start + 3000), reset)
  const done = tick(active, active.deadline!)
  const changed = step(done, { type: 'settings', minutes }, active.deadline!)
  assert.equal(changed.status, 'finished')
  assert.equal(changed.remainingMs, 0)
  assert.equal(toggle(changed, active.deadline!).remainingMs, minute)
})

test('timer | midnight belongs to the new local day, not the day the timer started', () => {
  const midnight = new Date(2026, 11, 15, 0, 0).getTime()
  const done = tick(toggle(initial(), start), start + 25 * minute)
  const ready = step(done, { type: 'reset' }, start + 25 * minute)
  const overnight = toggle(ready, midnight - 25 * minute)
  const after = tick(reload(overnight, midnight + minute), midnight + minute)
  assert.equal(after.day, '2026-12-15')
  assert.equal(after.completed, 1)
  assert.equal(after.focusMs, 25 * minute)
  assert.equal(after.cycle, 2)
  const before = toggle(ready, midnight - 25 * minute - 1)
  const late = tick(reload(before, midnight + minute), midnight + minute)
  assert.equal(late.status, 'finished')
  assert.equal(late.completed, 0)
  assert.equal(late.focusMs, 0)
  assert.equal(late.cycle, 2)
  const idle = tick(ready, midnight)
  assert.equal(idle.completed, 0)
  assert.equal(idle.cycle, 1)
})

test('timer | corrupted or incompatible snapshots reset without creating fake completions', () => {
  const fresh = initial()
  const invalid = [
    '', 'null', 'not JSON', '[]', '{"version":1}',
    ...[
      { version: 2 }, { day: 'yesterday' }, { mode: 'other' }, { status: 'running' },
      { deadline: start }, { status: 'finished' }, { remainingMs: -1 }, { cycle: 5 },
      { muted: 'false' }, { task: null }, { minutes: { focus: 1, short: 5, long: 0 } },
    ].map(patch => JSON.stringify({ ...fresh, task: 'invalid', ...patch })),
  ]
  for (const raw of invalid) assert.deepEqual(restore(raw, start), fresh)
})

test('clock | saves before ringing on wake, stays silent on reload or when muted', t => {
  let now = start
  let raw = ''
  const effects: string[] = []
  const host: ClockHost = {
    now: () => now,
    load: () => raw,
    save(value) {
      raw = value
      effects.push('save ' + JSON.parse(value).status)
    },
    ring: () => { effects.push('ring') },
    report: message => assert.fail(message),
  }
  function open() {
    const clock = createClock(host)
    t.after(() => clock.dispose())
    return clock
  }
  const active = open()
  active.send({ type: 'toggle' })
  now += 1500
  active.send({ type: 'tick' })
  assert.equal(active.get().text, '24:59')
  assert.deepEqual(effects, ['save running'])
  active.dispose()
  now += 60 * minute
  const wake = open()
  wake.send({ type: 'tick' })
  assert.equal(wake.get().text, '00:00')
  assert.equal(wake.get().focusMinutes, 25)
  wake.dispose()
  const reloaded = open()
  assert.equal(reloaded.get().status, 'finished')
  assert.deepEqual(effects, ['save running', 'save finished', 'ring'])
  reloaded.send({ type: 'mute' })
  reloaded.send({ type: 'toggle' })
  assert.equal(reloaded.get().mode, 'short')
  now += 5 * minute
  reloaded.send({ type: 'tick' })
  assert.equal(reloaded.get().status, 'finished')
  assert.equal(reloaded.get().completed, 1)
  assert.equal(effects.filter(e => e === 'ring').length, 1)
  assert.equal(restore(raw, now).muted, true)
})
