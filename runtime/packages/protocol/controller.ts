import type { Controller, Options, Presentation, Scene, Stamp } from './contract.ts'
import {
  ChannelError, MAX_U32, Rejection, isId, sameStamp, semanticsMatch, snapshot,
  validateSnapshot, type Notification, type Replace
} from './codec.ts'
import { encodeSceneFrame, SCENE_MUTATIONS } from './mutation.ts'
import { copyBackdrops } from './effects.ts'

type Batch = { data: Stamp; handlers: Map<number, () => void>; onActivated?: () => void }
type Captured = Batch & { data: Omit<Presentation,'bytes'>; frame:Replace }

function stampOf({ session, view, revision }: Stamp): Stamp {
  return { session, view, revision }
}

function capture(stamp: Stamp, scene: Scene): Captured {
  const frame = snapshot(stamp, scene)
  validateSnapshot(frame)
  const handlers = new Map<number, () => void>()
  const semantics: { id: number; label: string; action: 'press' }[] = []
  for (const r of scene.rects) {
    if (r.onPress == null) continue
    if (typeof r.onPress !== 'function') throw new Rejection(1, 'invalid press handler')
    handlers.set(r.id, r.onPress)
    semantics.push({ id: r.id, label: r.label ?? '', action: 'press' })
  }
  let backdrops:Scene['backdrops']=undefined
  try { backdrops = copyBackdrops(scene.backdrops, frame.rects.length) }
  catch (e) { throw new Rejection(1, String(e)) }
  const data = { ...stamp, semantics, ...(backdrops?.length ? {backdrops} : {}) }
  if (!semanticsMatch(frame, data)) throw new Rejection(1, 'missing accessible label')
  return { data, handlers, frame }
}

// Never read new props when replaying an acknowledged snapshot. Preserve
// geometry, but omit actions already revoked by unmount.
function restamp(batch: Captured, stamp: Stamp): Captured {
  const { handlers, data } = batch
  const semantics = data.semantics.filter(entry => handlers.has(entry.id))
  const rects = batch.frame.rects.map(r=>r.flags && !handlers.has(r.id)?{...r,flags:0}:r)
  const frame = {...batch.frame,...stamp,rects}
  return { handlers, frame, data: { ...data, ...stamp, semantics }, onActivated:batch.onActivated }
}

// The same ordered receiver handles local notifications and decoded IPC
// messages. In particular, Applied alone cannot redirect input to a new tree.
export class ReplyQueue<T extends Batch = Batch & {data:Presentation}> {
  current: T | null = null
  pending: T | null = null
  applied = false
  serial = 0

  begin(batch: T) {
    if (this.pending) throw new ChannelError('Submission already in flight')
    this.pending = batch
  }

  receive(msg: Notification): boolean {
    if (msg.kind === 5) {
      const batch = this.current
      if (!batch || !sameStamp(msg, batch.data) || !isId(msg.serial) || msg.serial <= this.serial ||
          !isId(msg.source) || msg.source > 3) return false
      this.serial = msg.serial
      const handler = batch.handlers.get(msg.nodeId)
      if (!handler) return false
      handler()
      return true
    }
    if (!this.pending || !sameStamp(msg, this.pending.data)) return false
    if (msg.kind === 2) {
      if (this.applied) return false
      this.applied = true
      return true
    }
    if (msg.kind === 3) {
      if (!this.applied) return false
      this.current = this.pending
    }
    this.pending = null
    this.applied = false
    return true
  }
}

export function createController(options: Options): Controller {
  const { core, view, timeoutMs = 5000 } = options
  if (!isId(view) || !(timeoutMs > 0 && timeoutMs <= 0x7fff_ffff)) throw new ChannelError('Invalid view options')
  let session = 0, slot = 0, revision = 0
  let replies = new ReplyQueue<Captured>()
  let mutations = false
  let baseline: Captured | null = null // last Activated, retained across reconnect
  let desired: Captured | null = null  // latest unsatisfied commit, can alias pending
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false, retrying = false

  function open() {
    const capabilities=core.capabilities()
    if (core.version() !== 2 || (capabilities & 7) !== 7) {
      throw new ChannelError('RSC2 requires snapshots, ordered notifications and press')
    }
    mutations=!!options.sceneMutations && !!(capabilities & SCENE_MUTATIONS)
    const next = options.nextSession()
    if (!isId(next) || next === session) throw new ChannelError('Expected a fresh session')
    session = next
    revision = 0
    slot = core.create(session, view)
    if (!isId(slot)) {
      slot = 0
      throw new ChannelError('Unable to allocate RSC2 view')
    }
  }

  function close() {
    clearTimeout(timer)
    const previous = slot
    slot = 0
    const candidate = replies.applied ? replies.pending : null
    replies = new ReplyQueue<Captured>()
    if (!previous) return
    // Lost transports may already be gone. Still invalidate both handles.
    try { if (candidate) core.abort(previous, candidate.data.revision) }
    catch (e) { options.error(new ChannelError(String(e))) }
    try { core.destroy(previous) }
    catch (e) { options.error(new ChannelError(String(e))) }
  }

  function nextStamp(): Stamp { return { session, view, revision: ++revision } }

  function reconnect() {
    if (disposed) return
    close()
    try {
      open()
      if (baseline) baseline = restamp(baseline, nextStamp())
      if (desired) desired = restamp(desired, nextStamp())
      const initial = baseline ?? desired
      if (initial) send(initial)
    } catch (error) {
      options.error(error instanceof Error ? error : new ChannelError(String(error)))
    }
  }

  function disconnect(reason: string) {
    if (retrying) {
      close()
      options.error(new ChannelError(reason + ' (retry failed)'))
      return
    }
    retrying = true
    reconnect()
    options.error(new ChannelError(reason))
  }

  function matches(stamp: Stamp) {
    return !!replies.pending && sameStamp(stamp, replies.pending.data)
  }

  function reject(stamp: Stamp, code: number, detail: string) {
    if (!matches(stamp)) return
    if (replies.applied) {
      try {
        if (core.abort(slot, stamp.revision) !== 0) return disconnect('RSC2 abort failed')
      } catch (e) { return disconnect(String(e)) }
    }
    finish({ ...stamp, kind: 4, code })
    options.error(new Rejection(code, detail))
  }

  function finish(msg: Notification) {
    if (!replies.receive(msg)) return
    clearTimeout(timer)
    if (msg.kind === 3) {
      baseline = replies.current
      const onActivated = baseline?.onActivated
      if (baseline) baseline.onActivated = undefined
      onActivated?.()
    }
    if (desired && sameStamp(msg, desired.data)) desired = null
    // Restoring only the baseline must not reset the retry budget for a
    // newer snapshot that repeatedly fails to receive an acknowledgement.
    if (!desired) retrying = false
    if (desired) send(desired)
  }

  function present(stamp: Stamp, swap: () => void) {
    if (!matches(stamp)) return
    // Host swap and the hit snapshot switch in this same JS turn.
    try { swap() }
    catch (e) { reject(stamp, 4, String(e)); return }
    if (!matches(stamp)) return
    let activated = false
    try { activated = core.activate(slot, stamp.revision) === 0 }
    catch (e) { disconnect(String(e)); return }
    if (!activated) {
      disconnect('RSC2 activation failed')
      return
    }
    finish({ ...stamp, kind: 3 })
  }

  function prepare(stamp: Stamp) {
    if (!matches(stamp)) return
    const { data,frame } = replies.pending!
    // The baseline may change while this commit waits behind a slow presenter.
    // A new connection has no acknowledged frame and always starts with Replace.
    const base = mutations ? replies.current?.frame ?? null : null
    const bytes = encodeSceneFrame(base,frame)
    let result: number
    try { result = core.stage(slot, bytes, true) } // semantics checked by capture
    catch (e) { disconnect(String(e)); return }
    if (result < 0) return disconnect('RSC2 channel rejected frame')
    if (result) return reject(stamp, result, 'snapshot rejected')
    replies.receive({ ...stamp, kind: 2 })
    try {
      const ready = options.prepare({
        ...stamp, bytes, semantics: data.semantics.map(entry => ({ ...entry })),
        ...(data.backdrops ? {backdrops:data.backdrops.map(b => ({...b}))} : {})
      },()=>matches(stamp))
      if (typeof ready === 'function') present(stamp, ready)
      else ready.then(swap => present(stamp, swap), e => reject(stamp, 4, String(e)))
    } catch (e) {
      reject(stamp, 4, String(e))
    }
  }

  function send(batch: Captured) {
    replies.begin(batch)
    const stamp = stampOf(batch.data)
    // Delayed continuations keep only the stamp, never callbacks or geometry.
    timer = setTimeout(() => {
      if (matches(stamp)) disconnect('RSC2 acknowledgement timed out')
    }, timeoutMs)
    queueMicrotask(() => prepare(stamp))
  }

  open()
  return {
    submit(scene, onActivated) {
      if (disposed) return
      if (revision === MAX_U32) reconnect()
      let batch: Captured
      try { batch = capture(nextStamp(), scene) }
      catch (e) { options.error(e instanceof Error ? e : new Rejection(1, String(e))); return }
      // Removed actions die immediately. Surviving IDs continue to dispatch
      // to the visible version's closure until the next Activated.
      for (const old of [baseline, replies.pending]) {
        if (old) for (const id of old.handlers.keys()) {
          if (!batch.handlers.has(id)) old.handlers.delete(id)
        }
      }
      batch.onActivated = onActivated
      desired = batch
      if (slot && !replies.pending) send(batch)
    },
    active() { return replies.current ? stampOf(replies.current.data) : null },
    hit(x, y) {
      if (!replies.current || !Number.isFinite(x) || !Number.isFinite(y)) return 0
      return core.hit(slot, replies.current.data.revision, Math.fround(x), Math.fround(y)) >>> 0
    },
    press(stamp, nodeId, source) {
      if (!replies.current || !sameStamp(stamp, replies.current.data)) return false
      if (replies.serial === MAX_U32) { reconnect(); return false }
      return replies.receive({ ...stamp, kind: 5, nodeId, source, serial: replies.serial + 1 })
    },
    recover() { retrying = false; reconnect() },
    dispose() {
      if (disposed) return
      disposed = true
      baseline = desired = null
      close()
    }
  }
}
