import { nextMode, restore, step, type Mode, type State, type Action, type Durations } from './model.ts'

export const names: Record<Mode, string> = {focus: '专注', short: '短休息', long: '长休息'}
export interface ClockHost {
  now(): number
  load(): string
  save(value: string): void
  ring(): void
  report(message: string): void
  scheduleBell?(deadline:number|null):void
}

const two = (n: number) => String(n).padStart(2, '0')
export function display(s: State) {
  const seconds = Math.max(0, Math.ceil(s.remainingMs / 1000))
  const text = two(Math.floor(seconds/60)) + ':' + two(seconds % 60)
  const next = names[nextMode(s)]
  const { mode, status, task, muted, minutes, completed } = s
  const cycle = s.cycle===4 && mode==='focus' && status!=='finished' ? 0 : s.cycle
  const primary = status === 'running' ? '暂停' : status === 'paused' ? '继续'
    : '开始' + (status === 'finished' ? next : names[mode])
  const endDate = s.deadline === null ? null : new Date(s.deadline)
  return {
    text, primary, next, mode, status, task, muted, minutes, completed, cycle,
    focusMinutes: Math.round(s.focusMs / 60000),
    round: mode === 'focus' && status !== 'finished' ? cycle % 4 + 1 : Math.max(1, cycle),
    progress: Math.max(0, Math.min(1, 1 - s.remainingMs / (minutes[mode] * 60000))),
    end: endDate ? two(endDate.getHours()) + ':' + two(endDate.getMinutes()) : '',
  }
}
export type View = ReturnType<typeof display>
export type { Mode, Action, Durations }

export function createClock(host: ClockHost, autoStart = true) {
  let raw = ''
  try { raw = host.load() } catch { host.report('暂时无法读取上次计时') }
  let state = restore(raw, host.now())
  let view = display(state)
  let stopped = true, saveError = false
  const listeners = new Set<() => void>()
  let timer: ReturnType<typeof setTimeout> | undefined

  function persist() {
    try {
      host.save(JSON.stringify(state))
      saveError = false
    } catch {
      if (!saveError) host.report('本次更改仅保留在当前窗口')
      saveError = true
    }
  }
  function schedule() {
    clearTimeout(timer)
    if (stopped) return
    // Only wake up when a displayed second or the calendar day changes.
    const now = host.now()
    const midnight = new Date(now)
    midnight.setHours(24, 0, 0, 0)
    let delay = Math.min(midnight.getTime() - now, 60000)
    if (state.status === 'running' && state.deadline !== null) {
      const left = state.deadline - now
      delay = Math.min(delay, left < 1 ? 1 : (left - 1) % 1000 + 1)
    }
    timer = setTimeout(() => send({ type:'tick' }), Math.max(1, delay))
  }
  function send(action: Action) {
    if (stopped) return
    const before = state
    state = step(state, action, host.now())
    const ended = before.status === 'running' && state.status === 'finished'
    const changedDay = state.day !== before.day
    // A running clock restores from its deadline. No disk writes on ordinary ticks.
    if (ended || action.type !== 'tick' || changedDay) persist()
    if (action.type !== 'tick' || ended || changedDay ||
        Math.ceil(before.remainingMs/1000) !== Math.ceil(state.remainingMs/1000)) {
      view = display(state)
      for (const listener of listeners) listener()
    }
    schedule()
    if (ended && !state.muted) {
      try { host.ring() } catch { host.report('铃声不可用，到时仍会显示提醒') }
    }
    if (ended || before.status!==state.status || before.muted!==state.muted || before.deadline!==state.deadline)
      host.scheduleBell?.(state.muted ? null : state.deadline)
  }
  function start() {
    if(!stopped) return
    stopped=false
    send({type:'tick'})
    if(state.status==='running' && !state.muted) host.scheduleBell?.(state.deadline)
  }
  if(autoStart) start()
  return {
    start,
    send,
    get: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    dispose() {
      stopped = true
      clearTimeout(timer)
      host.scheduleBell?.(null)
      listeners.clear()
    },
  }
}
export type Clock = ReturnType<typeof createClock>
