import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const vectors = JSON.parse(readFileSync(new URL('../../../docs/scene-v2-vectors.json', import.meta.url)))
const frames = Object.fromEntries(Object.entries(vectors.packets).map(([name, hex]) => [
  name, Buffer.from(hex.replaceAll(' ', ''), 'hex'),
]))
const limit = 131072
const out = process.env.NUO_CORE_OUT || process.env.PAPER_CORE_OUT || fileURLToPath(new URL('../../build/unified/', import.meta.url))

function wasmAPI() {
  const module = new WebAssembly.Module(readFileSync(join(out, 'scene.wasm')))
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  const api = new WebAssembly.Instance(module).exports
  return {
    ...api,
    bytes: slot => new Uint8Array(api.memory.buffer, api.rsc_input(slot), limit),
  }
}

async function nativeAPI() {
  const { default: koffi } = await import('koffi')
  const ext = { win32: 'dll', darwin: 'dylib' }[process.platform] ?? 'so'
  const lib = koffi.load(join(out, 'scene.' + ext))
  const pointer = lib.func('void* rsc_input(uint32_t)')
  return {
    rsc_version: lib.func('uint32_t rsc_version(void)'),
    rsc_capabilities: lib.func('uint32_t rsc_capabilities(void)'),
    rsc_create: lib.func('uint32_t rsc_create(uint32_t, uint32_t)'),
    rsc_destroy: lib.func('void rsc_destroy(uint32_t)'),
    rsc_input: pointer,
    bytes: slot => new Uint8Array(koffi.view(pointer(slot), limit)),
    rsc_stage: lib.func('int rsc_stage(uint32_t, uint32_t, uint32_t)'),
    rsc_activate: lib.func('int rsc_activate(uint32_t, uint32_t)'),
    rsc_abort: lib.func('int rsc_abort(uint32_t, uint32_t)'),
    rsc_hit: lib.func('uint32_t rsc_hit(uint32_t, uint32_t, float, float)'),
  }
}

function edit(packet, offset, value, type = 'UInt32') {
  const copy = Buffer.from(packet)
  copy['write' + type + 'LE'](value, offset)
  return copy
}
const version = (packet, rev) => edit(packet, 20, rev)

// Deliberately use the spec vectors as the geometry source. The test does
// not depend on a production encoder, validation layer, or host controller.
function rectangles(rev, count, start = 1) {
  const buf = Buffer.alloc(44 + 28 * count)
  frames.first.copy(buf, 0, 0, 44)
  buf.writeUInt32LE(buf.length - 24, 8)
  buf.writeUInt32LE(rev, 20)
  buf.writeUInt32LE(count, 40)
  for (let i = 0; i < count; ++i) {
    const at = 44 + i * 28
    frames.first.copy(buf, at, 44, 72)
    buf.writeUInt32LE(start + i, at)
  }
  return buf
}

// A separate fixture writer keeps the protocol assertions independent of the
// production TypeScript encoder and the renderer's choice of packet type.
function rect(id, x = 0, width = 40, flags = 1, rgba = 0xffc4daa4) {
  const record = Buffer.from(frames.first.subarray(44, 72))
  record.writeUInt32LE(id)
  record.writeFloatLE(x, 4)
  record.writeFloatLE(width, 12)
  record.writeUInt32LE(rgba, 20)
  record.writeUInt32LE(flags, 24)
  return record
}

function mutation(revision, base, count, removed = [], puts = []) {
  const buf = Buffer.alloc(40 + 4 * removed.length + 32 * puts.length)
  frames.first.copy(buf, 0, 0, 24)
  buf.writeUInt16LE(6, 4)
  buf.writeUInt32LE(buf.length - 24, 8)
  ;[revision, base, count, removed.length, puts.length].forEach((n, i) => buf.writeUInt32LE(n, 20 + i*4))
  let p = 40
  for (const id of removed) { buf.writeUInt32LE(id, p); p += 4 }
  for (const [index, record] of puts) {
    buf.writeUInt32LE(index, p)
    record.copy(buf, p+4)
    p += 32
  }
  return buf
}

for (const [name, load] of [['Wasm', wasmAPI], ['native', nativeAPI]]) {
  if (name === 'native' && process.argv.includes('--web')) continue
  const api = await load()
  const { rsc_create: create, rsc_destroy: destroy, rsc_activate: activate,
    rsc_abort: abort, rsc_stage: stageRaw } = api

  function slot(t, session = 41, view = 3) {
    const handle = create(session, view)
    assert.ok(handle > 0)
    t.after(() => destroy(handle))
    return handle
  }
  function stage(s, packet, ok = 1) {
    api.bytes(s).set(packet)
    return stageRaw(s, packet.length, ok)
  }
  function apply(s, packet) {
    assert.equal(stage(s, packet), 0)
    assert.equal(activate(s, packet.readUInt32LE(20)), 0)
  }
  const hit = (...args) => api.rsc_hit(...args) >>> 0
  function checkHits(s, snapshot) {
    const rev = frames[snapshot].readUInt32LE(20)
    for (const vector of vectors.hits.filter(v => v.snapshot === snapshot)) {
      assert.equal(hit(s, rev, ...vector.xy), vector.id, snapshot + ' at ' + vector.xy)
    }
  }

  test(name + ' | protocol and view handle lifetime', t => {
    assert.equal(api.rsc_version(), 2)
    assert.equal(api.rsc_capabilities(), 15)
    assert.equal(create(0, 3), 0)
    assert.equal(create(41, 0), 0)
    const slots = Array.from({ length: 8 }, (_, i) => slot(t, 41, i + 3))
    const first = slots[0]
    assert.equal(create(42, 3), 0)
    assert.equal(create(41, 3), 0)
    for (let i = 0; i < slots.length; i++) api.bytes(slots[i]).fill(i)
    for (let i = 0; i < slots.length; i++) {
      assert.equal(api.bytes(slots[i])[0], i)
      assert.equal(api.bytes(slots[i])[limit - 1], i)
    }
    apply(first, frames.first)
    destroy(first)
    const next = slot(t, 42, 3)
    assert.notEqual(first, next)
    assert.ok(!api.rsc_input(first))
    assert.equal(stageRaw(first, 100, 1), -2)
    assert.equal(activate(first, 1), -2)
    assert.equal(abort(first, 1), -2)
    assert.equal(hit(first, 1, 15, 15), 0)
    assert.equal(hit(next, 1, 15, 15), 0)
    assert.equal(stage(next, frames.first), -2)
    apply(next, frames.afterRestart)
    destroy(first)
    checkHits(next, 'afterRestart')
  })

  test(name + ' | activation, rejection, reordered frames and independent views', t => {
    const s = slot(t)
    assert.equal(create(41, 3), 0)
    assert.equal(stage(s, frames.view4), -2)
    assert.equal(stage(s, frames.first), 0)
    assert.equal(hit(s, 1, 15, 15), 0)
    assert.equal(activate(s, 0), 2)
    api.bytes(s).fill(0xff) // input can change after stage
    assert.equal(activate(s, 1), 0)
    checkHits(s, 'first')
    assert.equal(stage(s, frames.badDuplicate), 1)
    assert.equal(stage(s, version(frames.first, 2)), 2)
    checkHits(s, 'first')
    assert.equal(stage(s, frames.moved), 0)
    assert.equal(activate(s, 2), 2)
    assert.equal(abort(s, 2), 2)
    checkHits(s, 'first')
    assert.equal(hit(s, 3, 15, 15), 0)
    assert.equal(activate(s, 3), 0)
    assert.equal(hit(s, 1, 15, 15), 0)
    assert.equal(stage(s, frames.first), 2)
    for (const snapshot of ['view4', 'fractional', 'afterRestart']) {
      const packet = frames[snapshot]
      const other = slot(t, packet.readUInt32LE(12), packet.readUInt32LE(16))
      apply(other, packet)
      checkHits(other, snapshot)
    }
    checkHits(s, 'moved')
  })

  test(name + ' | aborted drawing and semantic errors keep last activation', t => {
    const s = slot(t)
    apply(s, frames.first)
    assert.equal(stage(s, version(frames.moved, 2), 0), 1)
    assert.equal(stage(s, version(frames.moved, 2)), 2)
    assert.equal(stage(s, frames.moved), 0)
    assert.equal(stage(s, rectangles(4, 0)), 3) // at most one candidate
    assert.equal(abort(s, 3), 0)
    assert.equal(activate(s, 3), 2)
    assert.equal(stage(s, version(frames.first, 4)), 2)
    checkHits(s, 'first')
    assert.equal(stage(s, rectangles(5, 1, 99)), 0)
    assert.equal(abort(s, 5), 0)
    apply(s, version(frames.first, 6))
    assert.equal(hit(s, 6, 15, 15), 9)
    apply(s, rectangles(7, 0))
    assert.equal(hit(s, 7, 15, 15), 0)
    assert.equal(stage(s, version(frames.first, 8)), 1) // deleted IDs
    apply(s, rectangles(9, 1, 99)) // aborted ID was never published
    assert.equal(hit(s, 9, 15, 15), 99)
  })

  test(name + ' | framing errors, corrupted lengths and complete bad payloads', t => {
    // At this layer -1 tells the host to reset. Use a fresh view per malformed input.
    for (const bad of [
      frames.first.subarray(0, 23), frames.first.subarray(0, 99), frames.press9,
      edit(frames.first, 0, 0), edit(frames.first, 4, 0x10001),
      edit(frames.first, 8, 0xffffffff), edit(frames.first, 12, 0),
      edit(frames.first, 16, 0), version(frames.first, 0),
    ]) {
      const tmp = create(41, 3)
      assert.equal(stage(tmp, bad), -1)
      destroy(tmp)
    }
    const tmp = create(41, 3)
    assert.equal(stageRaw(tmp, limit + 1, 1), -1)
    destroy(tmp)
    const s = slot(t)
    apply(s, frames.first)
    let rev = 1
    const invalid = [
      edit(frames.moved.subarray(0, 24), 8, 0),
      edit(frames.moved, 40, 0xffffffff), edit(frames.moved, 40, 1),
      edit(frames.moved, 44, 0), edit(frames.moved, 68, 2),
      edit(frames.moved, 32, 0, 'Float'), edit(frames.moved, 84, -1, 'Float'),
      edit(frames.moved, 76, -1000001, 'Float'), edit(frames.moved, 88, 1000001, 'Float'),
    ]
    for (const offset of [24, 28, 32, 36, 76, 80, 84, 88]) {
      for (const x of [NaN, Infinity, -Infinity]) invalid.push(edit(frames.moved, offset, x, 'Float'))
    }
    for (const frame of invalid) {
      assert.equal(stage(s, version(frame, ++rev)), 1)
      assert.equal(activate(s, rev), 2)
      assert.equal(stage(s, version(frames.moved, rev)), 2)
      checkHits(s, 'first')
    }
    assert.equal(stage(s, rectangles(++rev, 4097)), 3)
    checkHits(s, 'first')
  })

  test(name + ' | view clipping, topmost noninteractive cover and unsigned IDs', t => {
    const s = slot(t, 41, 5)
    apply(s, frames.fractional)
    assert.equal(hit(s, 1, -1, 2), 0)
    assert.equal(hit(s, 1, 1, 5.25), 0)
    assert.equal(hit(s, 1, NaN, 2), 0)
    const shifted = edit(version(frames.fractional, 2), 24, -5, 'Float')
    apply(s, shifted)
    assert.equal(hit(s, 2, -2.5, 1.25), 9)
    const next = slot(t)
    const covered = edit(edit(edit(frames.first, 68, 1), 96, 0), 72, 0xffffffff)
    apply(next, version(covered, 0xffffffff))
    assert.equal(hit(next, 0xffffffff, 15, 15), 0xffffffff)
    assert.equal(stage(next, frames.first), 2)
  })

  test(name + ' | capacity and stable IDs at the history limit', t => {
    const s = slot(t)
    for (let rev = 1; rev <= 4; ++rev) {
      apply(s, rectangles(rev, 4096, 1 + (rev - 1) * 4096))
      assert.equal(hit(s, rev, 0, 0), rev * 4096)
    }
    assert.equal(stage(s, rectangles(5, 1, 16385)), 3)
    assert.equal(hit(s, 4, 0, 0), 16384)
    assert.equal(stage(s, rectangles(6, 1, 1)), 1)
    apply(s, rectangles(7, 1, 16384))
    assert.equal(hit(s, 7, 0, 0), 16384)
  })

  test(name + ' | Mutation needs an activated base, callback-only revisions preserve order', t => {
    const s = slot(t)
    assert.equal(stage(s, mutation(1, 0, 0)), 2)
    assert.equal(stage(s, mutation(2, 1, 0)), 2)
    apply(s, version(frames.first, 3))
    assert.equal(stage(s, mutation(4, 2, 2), 0), 2)
    assert.equal(stage(s, mutation(4, 3, 2)), 2)
    assert.equal(stage(s, mutation(5, 3, 2)), 0)
    assert.equal(hit(s, 3, 15, 15), 9)
    assert.equal(hit(s, 5, 15, 15), 0)
    assert.equal(activate(s, 5), 0)
    assert.equal(hit(s, 3, 15, 15), 0)
    assert.equal(hit(s, 5, 15, 15), 9)
    apply(s, mutation(6, 5, 2, [], [[1, rect(9, 60, 20)]]))
    assert.equal(hit(s, 6, 15, 15), 7)
    assert.equal(hit(s, 6, 60, 15), 9)
    assert.equal(hit(s, 6, 80, 15), 0)
  })

  test(name + ' | Mutation updates, moves, inserts and deletes without exposing a candidate', t => {
    const s = slot(t)
    apply(s, rectangles(1, 4))
    const update = mutation(2, 1, 3, [2, 3], [
      [0, rect(4, 0, 10)], [2, rect(5, 15, 5, 0, 0)],
    ])
    assert.equal(stage(s, update), 0)
    api.bytes(s).fill(0xee)
    assert.equal(hit(s, 1, 15, 2), 4)
    assert.equal(activate(s, 2), 0) // [4, 1, 5]
    assert.equal(hit(s, 2, 15, 2), 5) // transparent and non-interactive still blocks
    assert.equal(hit(s, 2, 1, 2), 1)
    apply(s, mutation(3, 2, 3, [], [[2, rect(4, 0, 10)]])) // [1, 5, 4]
    assert.equal(hit(s, 3, 1, 2), 4)
    assert.equal(hit(s, 3, 15, 2), 5)
    assert.equal(hit(s, 3, 25, 2), 1)
    assert.equal(stage(s, mutation(4, 3, 4, [], [[3, rect(2)]])), 1)
    assert.equal(stage(s, rectangles(5, 1, 3)), 1)
    // Reuse vacant storage for new IDs after the prior shrink, then clear.
    apply(s, mutation(6, 3, 5, [], [[0, rect(6)], [4, rect(7, 65, 40)]]))
    assert.equal(hit(s, 6, 79, 2), 7)
    assert.equal(hit(s, 6, 80, 2), 0) // mutation preserved the viewBox
    apply(s, mutation(7, 6, 0, [1, 4, 5, 6, 7]))
    assert.equal(hit(s, 7, 1, 1), 0)
    apply(s, mutation(8, 7, 1, [], [[0, rect(0xffffffff)]]))
    assert.equal(hit(s, 8, 1, 1), 0xffffffff)
  })

  test(name + ' | Mutation abort, busy view and failed semantics never consume logical IDs', t => {
    const s = slot(t)
    apply(s, frames.first)
    const change = mutation(2, 1, 2, [9], [[1, rect(21)]])
    assert.equal(stage(s, change), 0)
    assert.equal(stage(s, mutation(3, 1, 2)), 3)
    assert.equal(abort(s, 3), 2)
    assert.equal(abort(s, 2), 0)
    assert.equal(activate(s, 2), 2)
    checkHits(s, 'first')
    assert.equal(stage(s, mutation(4, 2, 2)), 2)
    assert.equal(stage(s, version(change, 5), 0), 1)
    assert.equal(stage(s, version(change, 5)), 2)
    checkHits(s, 'first')
    apply(s, mutation(6, 1, 3, [], [[2, rect(21)]]))
    assert.equal(hit(s, 6, 15, 15), 21)
    apply(s, mutation(7, 6, 2, [21]))
    assert.equal(hit(s, 7, 15, 15), 9)
    assert.equal(stage(s, mutation(8, 7, 3, [], [[0, rect(21)]])), 1)
  })

  test(name + ' | Mutation rejects malformed counts, duplicate edits and invalid geometry atomically', t => {
    const s = slot(t)
    apply(s, frames.first)
    const ok = mutation(2, 1, 2)
    const bad = [
      edit(ok.subarray(0, 36), 8, 12), edit(ok, 32, 0xffffffff), edit(ok, 36, 0xffffffff),
      edit(ok, 28, 0), edit(ok, 28, 3), mutation(2, 1, 1, [0]), mutation(2, 1, 1, [55]),
      mutation(2, 1, 0, [7, 7]), mutation(2, 1, 2, [7], [[0, rect(7)]]),
      mutation(2, 1, 2, [], [[1, rect(7)], [0, rect(9)]]),
      mutation(2, 1, 2, [], [[0, rect(7)], [0, rect(9)]]),
      mutation(2, 1, 2, [], [[0, rect(7)], [1, rect(7)]]),
      mutation(2, 1, 4, [], [[0, rect(21)], [1, rect(21)]]),
      mutation(2, 1, 2, [], [[2, rect(7)]]), mutation(2, 1, 2, [], [[0, rect(31)]]),
      mutation(2, 1, 3, [], [[0, rect(0)]]), mutation(2, 1, 3, [], [[0, rect(7)]]),
      mutation(2, 1, 2, [], [[0, rect(7, NaN)]]),
      mutation(2, 1, 2, [], [[0, rect(7, 0, 0)]]),
      mutation(2, 1, 2, [], [[0, rect(7, 0, 40, 2)]]),
    ]
    assert.equal(stage(s, edit(ok, 16, 20)), -2)
    assert.equal(stage(s, edit(ok, 12, 42)), -2)
    assert.equal(stage(s, edit(ok, 8, 15)), -1)
    assert.equal(stage(s, edit(ok, 4, 0x10006)), -1)
    assert.equal(stage(s, mutation(2, 1, 4097)), 3)
    assert.equal(stage(s, mutation(3, 1, 0, Array(4097).fill(1))), 3)
    let rev = 3
    for (const msg of bad) {
      assert.equal(stage(s, version(msg, ++rev)), 1, 'invalid message at revision ' + rev)
      assert.equal(stage(s, version(ok, rev)), 2)
      assert.equal(activate(s, rev), 2)
      checkHits(s, 'first')
    }
    apply(s, mutation(++rev, 1, 2, [], [[0, rect(7, 60, 10)]]))
    assert.equal(hit(s, rev, 66, 2), 7)
  })

  test(name + ' | Mutation fills the exact byte limit and respects permanent ID capacity', t => {
    const s = slot(t)
    apply(s, rectangles(1, 4096))
    const puts = Array.from({ length: 4094 }, (_, i) => [i, rect(i < 6 ? 4097+i : i+1)])
    const full = mutation(2, 1, 4096, [1, 2, 3, 4, 5, 6], puts)
    assert.equal(full.length, limit)
    apply(s, full)
    assert.equal(hit(s, 2, 2, 2), 4096)
    for (let i = 1; i <= 3; ++i) apply(s, rectangles(2+i, 4096, 1 + i*4096))
    assert.equal(stage(s, mutation(6, 5, 4096, [16384], [[4095, rect(16385)]])), 3)
    assert.equal(hit(s, 5, 2, 2), 16384)
    apply(s, mutation(7, 5, 4096, [], [[4095, rect(16384, 60, 10)]]))
    assert.equal(hit(s, 7, 2, 2), 16383)
    assert.equal(hit(s, 7, 60, 2), 16384)
  })

  test(name + ' | seeded mutation stream matches full replacements through growth and reordering', t => {
    const patch = slot(t), reference = slot(t, 41, 4)
    let seed = 61479, next = 1, current = [], base = 1
    function random(n) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return Math.floor(seed * n / 2 ** 32)
    }
    apply(patch, rectangles(1, 0))
    apply(reference, edit(rectangles(1, 0), 16, 4))
    for (let rev = 2; rev <= 180; ++rev) {
      const removed = [], fresh = [], unchanged = []
      const change = id => rect(id, random(80), random(19)+1, random(2), random(0x100000000))
      for (const record of current) {
        const n = random(5), id = record.readUInt32LE()
        if (n === 0) removed.push(id)
        else if (n < 3) fresh.push(change(id))
        else unchanged.push(record)
      }
      const inserts = random(14)
      for (let i = 0; i < inserts; ++i) fresh.push(change(next++))
      const final = unchanged.slice()
      for (const record of fresh) final.splice(random(final.length+1), 0, record)
      const puts = final.flatMap((record, i) => fresh.includes(record) ? [[i,record]] : [])
      assert.equal(stage(patch, mutation(rev, base, final.length, removed, puts)), 0)
      if (rev % 7 === 0) {
        assert.equal(abort(patch, rev), 0)
      } else {
        assert.equal(activate(patch, rev), 0)
        const snapshot = edit(rectangles(rev, final.length), 16, 4)
        final.forEach((record, i) => record.copy(snapshot, 44 + 28*i))
        apply(reference, snapshot)
        current = final
        base = rev
      }
      for (let x = 0; x < 80; ++x)
        assert.equal(hit(patch, base, x, 12), hit(reference, base, x, 12), 'revision ' + rev + ' x=' + x)
    }
  })
}
