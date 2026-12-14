import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { fromWasm } from '@paper/core'
import type { Presentation, Scene } from '@paper/protocol'
import { decodeFrame, FrameDecoder, Rejection } from '@paper/protocol'
import { createController, ReplyQueue } from '@paper/protocol'

const worker = fileURLToPath(new URL('./recovery-worker.ts', import.meta.url))
const wasm = readFileSync(new URL('../../build/unified/scene.wasm', import.meta.url))
const fixtures = JSON.parse(readFileSync(new URL('../../../docs/scene-v2-vectors.json', import.meta.url), 'utf8'))
const packet = (name: string) => Buffer.from(fixtures.packets[name].replaceAll(' ', ''), 'hex')

// One short-lived worker per session. No listening sockets or shared services.
function replica(t: TestContext, session: number, cut: number, expectedHit: number) {
  const child = spawn(process.execPath, [
    '--experimental-strip-types', worker, String(session), String(cut), String(expectedHit),
  ], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true, timeout: 8000 })
  const closed = once(child, 'close')
  t.after(async () => {
    child.stdin.end()
    await closed
  })
  const receiver = new ReplyQueue()
  const frames = (async function* () {
    const decoder = new FrameDecoder()
    for await (const chunk of child.stdout) {
      for (const bytes of decoder.push(chunk)) yield decodeFrame(bytes)
    }
    decoder.finish()
  })()
  return {
    pid: child.pid, receiver,
    send(data: Presentation) {
      receiver.begin({ data, handlers: new Map() })
      child.stdin.write(data.bytes.subarray(0, 7))
      child.stdin.write(data.bytes.subarray(7))
    },
    async receive(kind: 2 | 3) {
      const next = await frames.next()
      assert.ok(!next.done, 'unexpected EOF')
      const msg = next.value
      assert.ok(msg.kind === kind)
      assert.ok(receiver.receive(msg), 'notification for the wrong submission')
      return msg
    },
    async end(fault: boolean) {
      if (!fault) child.stdin.end()
      assert.ok((await frames.next()).done, 'unexpected trailing notification')
      assert.deepEqual(await closed, [fault ? 73 : 0, null])
    },
  }
}

// In this test the local Wasm core handles synchronous hit testing. The
// controller may present a frame only when the DLL replica has activated it.
for (const cut of [4, 3]) {
  const title = cut === 4 ? 'loss before Applied 4' : 'loss after Applied 3'
  test('T6 native pipe | ' + title, { timeout: 20_000 }, async t => {
    let session = 40
    const calls: number[] = []
    const swaps: string[] = []
    const errors: Error[] = []
    const requests: { data: Presentation; finish: () => void }[] = []
    const controller = createController({
      core: fromWasm(wasm), view: 3, nextSession: () => ++session,
      timeoutMs: 10_000, error: e => errors.push(e),
      prepare: data => new Promise<() => void>(resolve => {
        requests.push({ data, finish: () => resolve(() => { swaps.push(data.session + '/' + data.revision) }) })
      }),
    })
    t.after(() => controller.dispose())
    const board = (revision: number): Scene => ({
      viewBox: [0, 0, 80, 40],
      rects: [
        { id: 7, x: 0, y: 0, width: 40, height: 40, fill: '#a4dac4' },
        { id: 9, x: revision === 3 ? 60 : 10, y: 10, width: 20, height: 20, fill: '#ffb564',
          onPress: () => { calls.push(revision) }, label: '移动橙色方块' },
      ],
    })
    async function request(channel: ReturnType<typeof replica>, revision: number) {
      await Promise.resolve() // controller schedules prepare on the next microtask
      const entry = requests.shift()
      assert.ok(entry)
      assert.equal(entry.data.revision, revision)
      channel.send(entry.data)
      return entry
    }

    const old = replica(t, 41, cut, 9)
    controller.submit(board(1))
    const first = await request(old, 1)
    assert.deepEqual(Buffer.from(first.data.bytes), packet('first'))
    await old.receive(2)
    const delayed = await old.receive(3)
    first.finish()
    await Promise.resolve()
    assert.equal(controller.hit(15, 15), 9)

    const bad = board(2)
    controller.submit({ ...bad, rects: [bad.rects[0], bad.rects[0]] })
    assert.ok(errors[0] instanceof Rejection && errors[0].code === 1)
    controller.submit(board(3))
    const moved = await request(old, 3)
    assert.deepEqual(Buffer.from(moved.data.bytes), packet('moved'))
    await old.receive(2)
    let cancelled = moved
    if (cut === 4) {
      await old.receive(3)
      moved.finish()
      await Promise.resolve()
      assert.equal(controller.hit(15, 15), 7)
      controller.submit(board(4))
      cancelled = await request(old, 4)
    }
    await old.end(true) // actual EOF, with the failed request still outstanding
    const baseline = cut === 4 ? 3 : 1
    const expected = baseline === 3 ? 7 : 9
    assert.equal(old.receiver.current?.data.revision, baseline)
    assert.equal(old.receiver.pending?.data.revision, cut)
    assert.equal(old.receiver.applied, cut === 3)
    assert.equal(controller.active()?.revision, baseline)
    const oldStamp = controller.active()!

    const fresh = replica(t, 42, 0, expected)
    controller.recover()
    assert.equal(controller.active(), null)
    assert.equal(controller.hit(15, 15), 0)
    const restored = await request(fresh, 1)
    const copy = packet(baseline === 3 ? 'afterRestart' : 'first')
    copy.writeUInt32LE(42, 12)
    assert.deepEqual(Buffer.from(restored.data.bytes), copy)
    assert.deepEqual(restored.data.semantics, first.data.semantics)
    await fresh.receive(2)
    // The previous session's real Activated has the same view and revision.
    assert.equal(fresh.receiver.receive(delayed), false)
    assert.equal(fresh.receiver.current, null)
    cancelled.finish() // stale completion must not swap the view
    await Promise.resolve()
    assert.equal(controller.active(), null)
    await fresh.receive(3)
    restored.finish()
    await Promise.resolve()
    assert.deepEqual(controller.active(), { session: 42, view: 3, revision: 1 })
    assert.equal(fresh.receiver.receive(delayed), false)
    assert.equal(controller.hit(15, 15), expected)
    assert.equal(controller.press(oldStamp, 9, 1), false)
    assert.equal(controller.press(controller.active()!, 9, 1), true)
    assert.deepEqual(calls, [baseline])
    assert.deepEqual(swaps, baseline === 3 ? ['41/1', '41/3', '42/1'] : ['41/1', '42/1'])

    // Only after the baseline is live may the desired update be retried.
    const retry = await request(fresh, 2)
    assert.deepEqual(retry.data.bytes.subarray(24), cancelled.data.bytes.subarray(24))
    await fresh.receive(2)
    await fresh.receive(3)
    retry.finish()
    await Promise.resolve()
    assert.equal(controller.hit(15, 15), expected === 7 ? 9 : 7)
    await fresh.end(false)
    assert.equal(errors.length, 1)
    t.diagnostic('worker ' + old.pid + ' -> ' + fresh.pid + ', replay 41/' + baseline + ' -> 42/1, hit ' + expected)
  })
}
