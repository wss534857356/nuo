export type Mode = 'focus' | 'short' | 'long'
export type Durations = Record<Mode, number>
export type Action =
  | { type: 'toggle' | 'tick' | 'reset' | 'skip' | 'mute' | 'ack' }
  | { type: 'mode'; mode: Mode }
  | { type: 'task'; task: string }
  | { type: 'settings'; minutes: Durations }

export type State = {
  version: 1
  mode: Mode
  status: 'idle' | 'running' | 'paused' | 'finished'
  minutes: Durations
  remainingMs: number
  deadline: number | null
  task: string
  muted: boolean
  day: string
  completed: number
  focusMs: number
  cycle: number
}

const minute = 60_000
const modes: Mode[] = ['focus', 'short', 'long']

function localDay(ms: number) {
  const date = new Date(ms)
  const two = (n: number) => String(n).padStart(2, '0')
  return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate())
}

function taskText(value: string) {
  // Count code points so truncating a task cannot split a surrogate pair.
  return Array.from(value.slice(0, 160)).slice(0, 80).join('')
}

function validMinutes(m: Durations) {
  return !!m && modes.every(key =>
    Number.isInteger(m[key]) && m[key] >= 1 && m[key] <= (key === 'focus' ? 120 : 60))
}

function durations({ focus, short, long }: Durations) {
  return { focus, short, long }
}

function initial(now: number): State {
  return {
    version: 1, mode: 'focus', status: 'idle', minutes: { focus: 25, short: 5, long: 15 },
    remainingMs: 25 * minute, deadline: null, task: '', muted: false,
    day: localDay(now), completed: 0, focusMs: 0, cycle: 0,
  }
}

// Hosts persist JSON.stringify(state). Leave an overdue running timer intact
// until the first tick so the host can observe the transition exactly once.
export function restore(raw: string, now: number): State {
  if (!raw) return initial(now)
  let saved: State
  try { saved = JSON.parse(raw) } catch { return initial(now) }
  if (saved?.version !== 1 || !modes.includes(saved.mode) || !validMinutes(saved.minutes) ||
      !['idle', 'running', 'paused', 'finished'].includes(saved.status) ||
      typeof saved.task !== 'string' || typeof saved.muted !== 'boolean' ||
      typeof saved.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(saved.day) ||
      !Number.isSafeInteger(saved.cycle) || saved.cycle < 0 || saved.cycle > 4 ||
      !Number.isSafeInteger(saved.completed) || saved.completed < 0 ||
      !Number.isSafeInteger(saved.focusMs) || saved.focusMs < 0) return initial(now)
  const { mode, status, minutes, remainingMs, deadline, task, muted, day, completed, focusMs, cycle } = saved
  const total = minutes[mode] * minute
  if (!Number.isSafeInteger(remainingMs) || remainingMs < 0 || remainingMs > total ||
      (status === 'finished') !== (remainingMs === 0) ||
      (status === 'idle' && remainingMs !== total)) return initial(now)
  if (status === 'running') {
    if (deadline === null || !Number.isSafeInteger(deadline) ||
        !Number.isFinite(new Date(deadline).getTime())) return initial(now)
  } else if (deadline !== null) return initial(now)
  return {
    version: 1, mode, status, minutes: durations(minutes), remainingMs, deadline,
    task: taskText(task), muted, day, completed, focusMs, cycle,
  }
}

export function nextMode(s: State): Mode {
  if (s.mode !== 'focus') return 'focus'
  return s.status === 'finished' && s.cycle === 4 ? 'long' : 'short'
}

function idle(s: State, mode: Mode): State {
  return { ...s, mode, status: 'idle', remainingMs: s.minutes[mode] * minute, deadline: null }
}

function advance(s: State, now: number): State {
  const day = localDay(now)
  if (day !== s.day) s = { ...s, day, completed: 0, focusMs: 0 }
  if (s.status !== 'running' || s.deadline === null) return s
  const left = s.deadline - now
  if (left > 0) {
    // Preserve subsecond progress across pauses and ignore stale earlier ticks.
    return left >= s.remainingMs ? s : { ...s, remainingMs: left }
  }
  const focused = s.mode === 'focus'
  const today = focused && localDay(s.deadline) === day
  return {
    ...s, status: 'finished', remainingMs: 0, deadline: null,
    cycle: focused ? s.cycle % 4 + 1 : s.cycle,
    completed: s.completed + (today ? 1 : 0),
    focusMs: s.focusMs + (today ? s.minutes.focus * minute : 0),
  }
}

export function step(state: State, action: Action, now: number): State {
  let s = advance(state, now)
  if (action.type === 'task') {
    const task = taskText(action.task)
    return task === s.task ? s : { ...s, task }
  }
  if (action.type === 'mute') return { ...s, muted: !s.muted }
  if (action.type === 'settings') {
    const m = action.minutes
    if (!validMinutes(m) || modes.every(key => m[key] === s.minutes[key])) return s
    const updated = { ...s, minutes: durations(m) }
    return s.status !== 'finished' && m[s.mode] !== s.minutes[s.mode] ? idle(updated, s.mode) : updated
  }
  // A button pressed as time expires still belongs to the previous phase.
  // The host rings on running -> finished unless muted. No auto-advancement.
  if (state.status === 'running' && s.status === 'finished') return s
  switch (action.type) {
    case 'tick': return s
    case 'mode': return modes.includes(action.mode) ? idle(s, action.mode) : s
    case 'reset': return idle(s, s.mode)
    case 'skip': return idle(s, nextMode(s))
    case 'ack': return s.status === 'finished' ? idle(s, nextMode(s)) : s
    case 'toggle':
      if (s.status === 'running') return { ...s, status: 'paused', deadline: null }
      if (s.status === 'finished') s = idle(s, nextMode(s))
      return {
        ...s, status: 'running', deadline: now + s.remainingMs,
        cycle: s.mode === 'focus' && s.cycle === 4 ? 0 : s.cycle,
      }
  }
}
