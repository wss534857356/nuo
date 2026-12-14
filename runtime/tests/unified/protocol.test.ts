import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate as flush } from 'node:timers/promises'
import { test } from 'node:test'
import { fromWasm } from '@nuo/core'
import type { Core, Options, Presentation, Scene, Stamp } from '@nuo/protocol'
import {
  ChannelError, FrameDecoder, MAX_BYTES, Rejection, ReplyQueue, createController,
  decodeFrame, decodeReplace, encodeFrame, encodeReplace, semanticsMatch, type Notification
} from '@nuo/protocol'

const vectors: {
  packets: Record<string, string>
  semantics: Record<string, Presentation['semantics']>
  hits: { snapshot: string; xy: [number, number]; id: number }[]
} = JSON.parse(readFileSync(new URL('../../../docs/scene-v2-vectors.json', import.meta.url), 'utf8'))
const binary = readFileSync(new URL('../../build/unified/scene.wasm', import.meta.url))
const packet = (name: string) => Buffer.from(vectors.packets[name].replaceAll(' ', ''), 'hex')
const stamp = (revision: number, session = 41, view = 3) => ({ session, view, revision })
const bytes = (b: Uint8Array) => Buffer.from(b)
const noop = () => {}

function notice(name: string): Notification {
  const msg = decodeFrame(packet(name))
  assert.notEqual(msg.kind, 1)
  return msg as Notification
}

function fixture(name: string, fn = noop) {
  const raw = packet(name)
  const { viewBox, rects, session, view, revision } = decodeReplace(raw)
  const semantics = vectors.semantics[name]
  const data: Presentation = { session, view, revision, bytes: raw, semantics }
  const handlers = new Map(semantics.map(item => [item.id, fn]))
  const scene: Scene = {
    viewBox,
    rects: rects.map(r => ({ ...r, label: semantics.find(s => s.id === r.id)?.label, onPress: handlers.get(r.id) }))
  }
  return { data, handlers, scene }
}

function host(prepare: Options['prepare'] = () => noop, core: Core = fromWasm(binary), timeoutMs = 5000) {
  let next = 41
  const errors: Error[] = []
  const ui = createController({ prepare, core, view: 3, nextSession: () => next++, timeoutMs,
    error: e => errors.push(e) })
  return { ui, errors }
}

function deferred() {
  let resolve!: (swap: () => void) => void
  let reject!: (error: Error) => void
  const promise = new Promise<() => void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

test('Worker presenter | a prepared bitmap is valid only during its own pending revision',async t=>{
  const pending=deferred()
  const valid:Array<()=>boolean>=[]
  const swaps:number[]=[]
  const {ui,errors}=host((data,current)=>{
    valid.push(current)
    assert.ok(current())
    if(valid.length===1)return pending.promise
    return ()=>{assert.ok(current());swaps.push(data.session)}
  })
  t.after(()=>ui.dispose())
  ui.submit(fixture('first').scene)
  await flush()
  assert.ok(valid[0]())
  ui.recover()
  assert.equal(valid[0](),false)
  pending.resolve(()=>swaps.push(-1))
  await flush()
  assert.deepEqual(swaps,[42])
  assert.equal(valid[1](),false)
  assert.deepEqual(errors,[])
})

test('RSC2 canonical bytes, including unaligned inputs and sRGB byte order', () => {
  for (const name of Object.keys(vectors.packets)) {
    const p = packet(name)
    const slice = Buffer.concat([Buffer.of(0), p]).subarray(1)
    if (name === 'badDuplicate') {
      assert.throws(() => decodeFrame(slice), Rejection)
      continue
    }
    const frame = decodeFrame(slice)
    assert.deepEqual(bytes(encodeFrame(frame)), p, name)
    if (frame.kind === 1) {
      const { scene, data } = fixture(name)
      assert.deepEqual(bytes(encodeReplace(data, scene)), p)
      assert.ok(semanticsMatch(frame, data))
    }
  }
  assert.equal(decodeReplace(packet('first')).rects[1].fill, '#ffb564ff')
  const rect = { id: 0xffffffff, x: -0.1, y: 1.7, width: 5, height: 6, fill: '#12aBcD01' }
  const out = encodeReplace(stamp(1), { viewBox: [0, 0, 1, 1], rects: [rect] })
  assert.deepEqual([...out.slice(64, 68)], [18, 171, 205, 1])
  assert.equal(decodeReplace(out).rects[0].id, 0xffffffff)
})

test('T1–T4 · delayed activation routes ordered press events to the correct closure', () => {
  const calls: number[] = []
  const q = new ReplyQueue()
  const core = fromWasm(binary)
  const slot = core.create(41, 3)
  q.begin(fixture('first', () => { calls.push(1) }))
  assert.equal(core.stage(slot, packet('first'), true), 0)
  assert.equal(q.receive(notice('active1')), false)
  assert.ok(q.receive(notice('applied1')))
  assert.equal(q.receive(notice('press9')), false)
  assert.equal(core.hit(slot, 1, 15, 15), 0)
  assert.equal(core.activate(slot, 1), 0)
  assert.ok(q.receive(notice('active1')))
  assert.ok(q.receive(notice('press9')))
  assert.equal(q.receive(notice('press9')), false)
  assert.deepEqual(calls, [1])

  q.begin({ data: { ...fixture('first').data, revision: 2, bytes: packet('badDuplicate') }, handlers: new Map() })
  const code = core.stage(slot, packet('badDuplicate'), true)
  const reject = { ...stamp(2), kind: 4 as const, code }
  assert.deepEqual(bytes(encodeFrame(reject)), packet('invalid2'))
  assert.ok(q.receive(reject))
  assert.equal(core.stage(slot, packet('badDuplicate'), true), 2)
  assert.equal(core.hit(slot, 1, 15, 15), 9)
  assert.ok(q.receive({ ...stamp(1), kind: 5, source: 2, serial: 2, nodeId: 9 }))

  q.begin(fixture('moved', () => { calls.push(3) }))
  assert.equal(core.stage(slot, packet('moved'), true), 0)
  assert.ok(q.receive(notice('applied3')))
  assert.equal(core.hit(slot, 1, 15, 15), 9)
  assert.ok(q.receive({ ...stamp(1), kind: 5, source: 3, serial: 3, nodeId: 9 }))
  assert.equal(core.activate(slot, 3), 0)
  assert.equal(core.hit(slot, 3, 15, 15), 7)
  assert.equal(core.hit(slot, 3, 60, 10), 9)
  const delayed: Notification[] = [notice('active3'), { ...stamp(3), kind: 5, source: 1, nodeId: 9, serial: 4 }]
  assert.deepEqual(calls, [1, 1, 1])
  for (const message of delayed) assert.ok(q.receive(message))
  assert.equal(q.receive({ ...stamp(1), kind: 5, source: 1, serial: 5, nodeId: 9 }), false)
  assert.equal(q.receive({ ...stamp(3), kind: 5, source: 3, serial: 3, nodeId: 9 }), false)
  assert.deepEqual(calls, [1, 1, 1, 3])
  const old = core.stage(slot, packet('first'), true)
  assert.deepEqual(bytes(encodeFrame({ kind: 4, ...stamp(1), code: old })), packet('rejectOld'))
  assert.equal(core.hit(slot, 3, 15, 15), 7)
  core.destroy(slot)
})

test('T5 · multiple Wasm views, clipping, fractional and half-open edges', () => {
  const core = fromWasm(binary)
  const slots = new Map<string, number>()
  for (const name of ['first', 'view4', 'fractional']) {
    const { data } = fixture(name)
    const slot = core.create(data.session, data.view)
    slots.set(name, slot)
    assert.ok(slot)
    assert.equal(core.stage(slot, data.bytes, true), 0)
    assert.equal(core.activate(slot, 1), 0)
  }
  assert.equal(core.hit(slots.get('fractional')!, 1, -1, 2), 0)
  for (const { snapshot, xy, id } of vectors.hits) {
    if (!slots.has(snapshot)) continue
    assert.equal(core.hit(slots.get(snapshot)!, 1, ...xy), id)
  }
  for (const slot of slots.values()) core.destroy(slot)
})

for (const activated of [false, true]) {
  test('T6 · recover while ' + (activated ? 'v4 pending after active v3' : 'v3 merely Applied'), async t => {
    const held = deferred()
    const latest = deferred()
    const sent: Presentation[] = []
    const calls: string[] = []
    const { ui, errors } = host(data => {
      sent.push(data)
      if (data.session === 41 && data.revision === (activated ? 4 : 3)) return held.promise
      if (data.session === 42 && data.revision === 2) return latest.promise
      return noop
    })
    t.after(() => ui.dispose())
    const first = fixture('first', () => { calls.push('first') }).scene
    const moved = fixture('moved', () => { calls.push('moved') }).scene
    ui.submit(first)
    await flush()
    ui.submit({ ...first, rects: [first.rects[0], first.rects[0]] })
    assert.equal((errors[0] as Rejection).code, 1)
    ui.submit(moved)
    await flush()
    if (activated) {
      ui.submit(first)
      await flush()
    }
    const old = ui.active()!
    ui.recover()
    assert.equal(ui.active(), null)
    assert.equal(ui.hit(15, 15), 0)
    await flush()
    assert.deepEqual(ui.active(), stamp(1, 42))
    assert.equal(ui.hit(15, 15), activated ? 7 : 9)
    const replay = sent.find(p => p.session === 42 && p.revision === 1)!
    if (activated) assert.deepEqual(bytes(replay.bytes), packet('afterRestart'))
    assert.equal(ui.press(old, 9, 1), false)
    assert.ok(ui.press(ui.active()!, 9, 2))
    assert.deepEqual(calls, [activated ? 'moved' : 'first'])
    held.resolve(() => { calls.push('stale swap') })
    await flush()
    assert.equal(calls.length, 1)
    assert.deepEqual(ui.active(), stamp(1, 42))
    latest.resolve(noop)
    await flush()
    assert.deepEqual(ui.active(), stamp(2, 42))
    assert.equal(ui.hit(15, 15), activated ? 9 : 7)
    assert.equal(errors.length, 1)
  })
}

test('T7 · one in flight + newest across 100 updates, revoked actions and unmount', async () => {
  const held = deferred()
  const end = deferred()
  const sent: number[] = [], calls: number[] = []
  const wasm = fromWasm(binary)
  let aborted = 0, released = 0
  const { ui, errors } = host(data => {
    sent.push(data.revision)
    if (data.revision === 1) return held.promise
    if (data.revision === 101) return end.promise
    return noop
  }, { ...wasm,
    abort(...a) { aborted++; return wasm.abort(...a) },
    destroy(slot) { released++; wasm.destroy(slot) }
  })
  for (let i = 1; i <= 100; ++i) {
    ui.submit(fixture(i === 100 ? 'moved' : 'first', () => { calls.push(i) }).scene)
  }
  await flush()
  assert.deepEqual(sent, [1])
  held.resolve(noop)
  await flush()
  assert.deepEqual(sent, [1, 100])
  assert.equal(ui.hit(15, 15), 7)
  assert.ok(ui.press(stamp(100), 9, 1))
  assert.deepEqual(calls, [100])
  ui.submit({ viewBox: [0, 0, 80, 40], rects: [] })
  assert.equal(ui.press(stamp(100), 9, 2), false)
  await flush()
  ui.dispose()
  ui.dispose()
  const replacement = host(() => noop, wasm)
  replacement.ui.submit(fixture('first').scene)
  end.resolve(() => { calls.push(-1) })
  await flush()
  assert.equal(ui.active(), null)
  assert.equal(ui.hit(15, 15), 0)
  assert.deepEqual([aborted, released], [1, 1])
  assert.deepEqual(calls, [100])
  assert.deepEqual(errors, [])
  assert.equal(replacement.ui.hit(15, 15), 9)
  replacement.ui.dispose()
})

test('T8 · fragmented/coalesced messages, fatal framing vs. recoverable content errors', () => {
  const parts = ['first', 'applied1', 'active1', 'press9', 'badDuplicate', 'moved'].map(packet)
  const wire = Buffer.concat(parts)
  for (let split = 0; split <= wire.length; ++split) {
    const stream = new FrameDecoder()
    const frames = [...stream.push(wire.subarray(0, split)), ...stream.push(wire.subarray(split))]
    stream.finish()
    assert.deepEqual(frames.map(bytes), parts)
  }
  const truncated = new FrameDecoder()
  truncated.push(wire.subarray(0, -1))
  assert.throws(() => truncated.finish(), ChannelError)
  for (const [offset, value] of [[0, 0], [4, 7], [4, 0x10001], [8, MAX_BYTES], [12, 0], [16, 0], [20, 0]]) {
    const frame = packet('first')
    frame.writeUInt32LE(value, offset)
    const stream = new FrameDecoder()
    assert.throws(() => stream.push(frame.subarray(0, 24)), ChannelError)
    assert.throws(() => stream.push(packet('first')), ChannelError)
  }
  for (const [offset, value] of [[40, 5], [24, 0x7fc00000], [44, 0], [68, 2]]) {
    const bad = packet('first')
    bad.writeUInt32LE(value, offset)
    const stream = new FrameDecoder()
    const [frame, good] = stream.push(Buffer.concat([bad, packet('moved')]))
    assert.throws(() => decodeFrame(frame), Rejection)
    assert.equal(decodeFrame(good).revision, 3)
  }
})

test('T9 · failed paint preparation keeps previous frame, action and accessibility semantics', async t => {
  const failed = deferred()
  let first = 0, later = 0
  const { ui, errors } = host(p => p.revision === 3 ? failed.promise : noop)
  t.after(() => ui.dispose())
  const a = fixture('first', () => { first++ })
  const b = fixture('moved', () => { later++ })
  ui.submit(a.scene)
  await flush()
  ui.submit({ ...a.scene, rects: a.scene.rects.map(r => ({ ...r, label: ' ' })) })
  ui.submit(b.scene)
  await flush()
  assert.equal(ui.hit(15, 15), 9)
  assert.ok(ui.press(stamp(1), 9, 1))
  failed.reject(Error('out of surfaces'))
  await flush()
  assert.deepEqual(errors.map(e => (e as Rejection).code), [1, 4])
  assert.deepEqual(ui.active(), stamp(1))
  assert.equal(ui.hit(15, 15), 9)
  for (const source of [1, 2, 3] as const) assert.ok(ui.press(stamp(1), 9, source))
  assert.deepEqual([first, later], [4, 0])
  ui.submit(b.scene)
  await flush()
  assert.equal(ui.press(stamp(1), 9, 1), false)
  assert.ok(ui.press(stamp(4), 9, 1))
  assert.equal(later, 1)
})

test('validate semantic stamp, every action, capacity and geometry before lossy conversion', () => {
  const { scene, data } = fixture('first')
  const frame = decodeReplace(data.bytes)
  const item = data.semantics[0]
  for (const patch of [{ session: 1 }, { view: 1 }, { revision: 2 }, { semantics: [] },
    { semantics: [item, item] }, { semantics: [{ ...item, id: 7 }] }, { semantics: [{ ...item, label: '' }] }]) {
    assert.equal(semanticsMatch(frame, { ...data, ...patch }), false)
  }
  for (const patch of [{ id: 0 }, { id: 1.1 }, { id: 2 ** 32 }, { width: 1e-100 }, { height: -1 },
    { x: NaN }, { y: Infinity }, { x: -1_000_001 }, { fill: 'red' }]) {
    const rect = { ...scene.rects[0], ...patch }
    assert.throws(() => encodeReplace(stamp(1), { ...scene, rects: [rect] }), Rejection)
  }
  const rects = Array.from({ length: 4096 }, (_, i) => ({ ...scene.rects[0], id: i + 1 }))
  assert.equal(encodeReplace(stamp(2), { ...scene, rects }).length, 44 + 4096 * 28)
  rects.push({ ...rects[0], id: 4097 })
  assert.throws(() => encodeReplace(stamp(3), { ...scene, rects }), { code: 3 })
})

test('startup capabilities, timeout, one retry, manual reconnect and clean disposal', async t => {
  const wasm = fromWasm(binary)
  for (const incompatible of [{ version: () => 1 }, { capabilities: () => 6 }, { create: () => 0 }]) {
    assert.throws(() => host(() => noop, { ...wasm, ...incompatible }), ChannelError)
  }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sent: Stamp[] = []
  const waits = [deferred(), deferred()]
  const { ui, errors } = host(p => {
    sent.push(stamp(p.revision, p.session, p.view))
    return waits[p.session - 41]?.promise ?? noop
  }, wasm, 40)
  t.after(() => ui.dispose())
  ui.submit(fixture('first').scene)
  await flush()
  for (let i = 0; i < 3; ++i) {
    t.mock.timers.tick(41)
    await flush()
  }
  assert.deepEqual(sent, [stamp(1), stamp(1, 42)])
  assert.equal(errors.length, 2)
  assert.equal(ui.active(), null)
  ui.recover()
  await flush()
  assert.deepEqual(ui.active(), stamp(1, 43))
  waits[0].resolve(() => { sent.push(stamp(99)) })
  waits[1].reject(Error('late'))
  await flush()
  assert.equal(sent.length, 3)
  assert.equal(errors.length, 2)
  assert.equal(ui.hit(15, 15), 9)
})

test('restoring a previous frame cannot re-enable removed actions or reset a failing frame’s retry budget', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sent: Presentation[] = []
  const stalled = deferred()
  const { ui, errors } = host(data => {
    sent.push(data)
    return data.revision === 1 ? noop : stalled.promise
  }, fromWasm(binary), 40)
  t.after(() => ui.dispose())
  ui.submit(fixture('first').scene)
  await flush()
  ui.submit({ viewBox: [0, 0, 80, 40], rects: [] })
  await flush()
  t.mock.timers.tick(41)
  await flush()
  assert.deepEqual(ui.active(), stamp(1, 42))
  assert.deepEqual(sent[2].semantics, [])
  assert.equal(decodeReplace(sent[2].bytes).rects[1].flags, 0)
  assert.equal(ui.press(stamp(1, 42), 9, 3), false)
  t.mock.timers.tick(41)
  await flush()
  assert.equal(ui.active(), null)
  assert.equal(sent.length, 4)
  assert.equal(errors.length, 2)
})

test('staged bytes are isolated from presenter mutations and throwing transport is retried once', async t => {
  const wasm = fromWasm(binary)
  let first = true
  const { ui, errors } = host(data => {
    assert.equal(data.semantics[0].label, '移动橙色方块')
    assert.equal(decodeReplace(data.bytes).rects[0].id, 7)
    data.semantics[0].label = 'changed'
    data.bytes.fill(0)
    return noop
  }, {
    ...wasm,
    stage(...args) {
      if (first) { first = false; throw new Error('transport lost') }
      return wasm.stage(...args)
    }
  })
  t.after(() => ui.dispose())
  ui.submit(fixture('first').scene)
  await flush()
  assert.deepEqual(ui.active(), stamp(1, 42))
  ui.recover()
  await flush()
  assert.deepEqual(ui.active(), stamp(1, 43))
  assert.equal(ui.hit(15, 15), 9)
  assert.equal(errors.length, 1)
})
