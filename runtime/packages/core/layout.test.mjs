import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const out = process.env.NUO_CORE_OUT || process.env.PAPER_CORE_OUT || fileURLToPath(new URL('../../build/unified/', import.meta.url))
const module = new WebAssembly.Module(readFileSync(join(out, 'scene.wasm')))
assert.deepEqual(WebAssembly.Module.imports(module), [])
const wasm = new WebAssembly.Instance(module).exports
const backends = [{
  name: 'Wasm', ...wasm,
  bytes: (p, length) => new Uint8Array(wasm.memory.buffer, p, length),
}]
if (!process.argv.includes('--web')) {
  const { default: koffi } = await import('koffi')
  const ext = { win32: 'dll', darwin: 'dylib' }[process.platform] ?? 'so'
  const lib = koffi.load(join(out, 'scene.' + ext))
  backends.push({
    name: 'native',
    pui_input: lib.func('void* pui_input(void)'),
    pui_output: lib.func('void* pui_output(void)'),
    pui_layout: lib.func('int pui_layout(uint32_t)'),
    rsc_create: lib.func('uint32_t rsc_create(uint32_t, uint32_t)'),
    rsc_destroy: lib.func('void rsc_destroy(uint32_t)'),
    rsc_input: lib.func('void* rsc_input(uint32_t)'),
    rsc_stage: lib.func('int rsc_stage(uint32_t, uint32_t, uint32_t)'),
    rsc_activate: lib.func('int rsc_activate(uint32_t, uint32_t)'),
    rsc_hit: lib.func('uint32_t rsc_hit(uint32_t, uint32_t, float, float)'),
    bytes: (p, length) => new Uint8Array(koffi.view(p, length)),
  })
}

// Independent wire encoder. Test exactly the slots used by external hosts.
const defaults = {
  width: -1, height: -1, grow: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0,
  paddingLeft: 0, gap: 0, align: 0, justify: 0, left: 0, top: 0, intrinsicWidth: 0,
  intrinsicHeight: 0, minWidth: 0, minHeight: 0, maxWidth: -1, maxHeight: -1,
}
const row = 1, column = 2, stack = 3
test('PUI1 | only auto-width paragraphs shrink, including inside nested rows',()=>{
  assert.deepEqual(layout(170,200,[
    {kind:row,gap:10},{width:60,height:36},
    {kind:column,paddingLeft:5,paddingRight:5},
    {kind:4,parent:2,intrinsicWidth:420,intrinsicHeight:60}
  ]),[[0,0,170,200],[0,0,60,36],[70,0,100,60],[75,0,90,60]])
  assert.deepEqual(layout(110,200,[
    {kind:row,gap:10},{kind:4,intrinsicWidth:100,minWidth:20},{kind:4,intrinsicWidth:80}
  ]).map(b=>b[2]),[110,60,40])
  assert.deepEqual(layout(100,200,[
    {kind:column},{kind:4,width:155},{kind:4,intrinsicWidth:140},{intrinsicWidth:140}
  ]).map(b=>b[2]),[100,155,100,140])
  run(encode(10,10,[{kind:4},{}]),3)
})
function encode(w, h, nodes) {
  const buf = Buffer.alloc(16 + 88 * nodes.length)
  buf.write('PUI1')
  buf.writeUInt32LE(nodes.length, 4)
  buf.writeFloatLE(w, 8)
  buf.writeFloatLE(h, 12)
  nodes.forEach((n, i) => {
    const p = 16 + i * 88
    buf.writeUInt32LE(n.id ?? i + 1, p)
    buf.writeUInt32LE(n.parent ?? (i ? 0 : 0xffffffff), p+4)
    buf.writeUInt32LE(n.kind ?? 0, p+8)
    buf.writeUInt32LE(n.absolute ?? 0, p+12)
    for (const [d, key] of Object.keys(defaults).entries()) {
      buf.writeFloatLE(n[key] ?? defaults[key], p+16+d*4)
    }
  })
  return buf
}

function run(frame, code = 0, length = frame.length) {
  let result
  for (const api of backends) {
    const bytes = api.bytes(api.pui_output(), code ? 65536 : frame.readUInt32LE(4) * 16)
    const previous = code ? Buffer.from(bytes) : null
    api.bytes(api.pui_input(), frame.length).set(frame)
    assert.equal(api.pui_layout(length), code, api.name + ' return code')
    if (previous) assert.deepEqual(Buffer.from(bytes), previous, 'rejection keeps prior output')
    if (result) assert.deepEqual(Buffer.from(bytes), result, 'DLL and Wasm outputs must match bit-for-bit')
    result = Buffer.from(bytes)
  }
  return result
}
function layout(...args) {
  const result = run(encode(...args))
  return Array.from({ length: result.length / 16 }, (_, i) =>
    [0, 4, 8, 12].map(offset => result.readFloatLE(i * 16 + offset)))
}

test('PUI1 | nested rows, columns, stack and absolute overlays use global coordinates', () => {
  const boxes = layout(420, 160, [
    { kind: row, width: 30, paddingLeft: 10, paddingRight: 20, paddingTop: 6,
      paddingBottom: 14, gap: 10, align: 3 },
    { kind: column, width: 120, paddingLeft: 4, paddingRight: 6, paddingTop: 5,
      paddingBottom: 5, gap: 4, align: 2, justify: 1 },
    { kind: stack, grow: 1, paddingLeft: 7, paddingRight: 3, paddingTop: 10,
      paddingBottom: 8, align: 1, justify: 2 },
    { absolute: 1, left: -4, top: 2, width: 32, height: 20, grow: 10 },
    { parent: 1, intrinsicWidth: 30, intrinsicHeight: 12, paddingLeft: 2,
      paddingRight: 3, paddingTop: 1, paddingBottom: 1 },
    { parent: 2, intrinsicWidth: 50, intrinsicHeight: 16 },
    { parent: 1, width: 40, height: 22 },
    { parent: 2, absolute: 1, left: -10, top: -5, intrinsicWidth: 17, height: 10 },
  ])
  assert.deepEqual(boxes, [
    [0, 0, 420, 160], [10, 6, 120, 140], [140, 6, 260, 140], [-4, 2, 32, 20],
    [89, 56, 35, 14], [247, 122, 50, 16], [84, 74, 40, 22], [130, 1, 17, 10],
  ])
})

test('PUI1 | space-between, explicit cross sizes and stretch constrained by min/max', () => {
  assert.deepEqual(layout(300, 200, [
    { kind: column, paddingLeft: 3, paddingRight: 7, paddingTop: 20, paddingBottom: 10,
      gap: 5, align: 3, justify: 3 },
    { height: 30 }, { intrinsicHeight: 20, width: 35, minWidth: 55 },
    { height: 10, maxWidth: 100 },
  ]), [[0, 0, 300, 200], [3, 20, 290, 30], [3, 105, 55, 20], [3, 180, 100, 10]])
  assert.deepEqual(layout(100, 20, [
    { kind: row, gap: 99, justify: 3, align: 2 },
    { intrinsicWidth: 15, intrinsicHeight: 9 },
  ])[1], [0, 11, 15, 9])
})

test('PUI1 | redistribute grow after multiple max-size clamps, no pixel rounding', () => {
  assert.deepEqual(layout(320, 80, [
    { kind: row, paddingLeft: 10, paddingRight: 10, gap: 10, align: 1 },
    { width: 50, height: 20, grow: 1, maxWidth: 60 },
    { width: 40, height: 30, grow: 3, maxWidth: 117 },
    { intrinsicWidth: 70, intrinsicHeight: 21, grow: 1 },
  ]), [[0, 0, 320, 80], [10, 30, 60, 20], [80, 25, 117, 30], [207, 29.5, 103, 21]])
  const fraction = layout(101, 31.5, [
    { kind: row, gap: .5 }, { width: 10, grow: 1 }, { intrinsicWidth: 10, grow: 2 },
  ])
  assert.deepEqual(fraction[1], [0, 0, Math.fround(10 + 80.5/3), 0])
  assert.deepEqual(fraction[2], [Math.fround(10.5 + 80.5/3), 0, Math.fround(10 + 161/3), 0])
})

test('PUI1 | shrink-wrapped containers use content extents and exclude absolute children', () => {
  assert.deepEqual(layout(100, 100, [
    { kind: stack, align: 1, justify: 1 },
    { kind: column, gap: 6, paddingTop: 3, paddingBottom: 1 },
    { kind: row, parent: 1, gap: 3 },
    { kind: stack, parent: 1, align: 3, justify: 3 },
    { parent: 2, intrinsicWidth: 20, intrinsicHeight: 10 },
    { parent: 3, intrinsicWidth: 30, intrinsicHeight: 8 },
    { parent: 2, intrinsicWidth: 40, intrinsicHeight: 12 },
    { parent: 3, absolute: 1, width: 1000, height: 1000 },
    { parent: 3, width: 14, height: 18 },
  ]), [
    [0, 0, 100, 100], [18.5, 30, 63, 40], [18.5, 33, 63, 12], [18.5, 51, 30, 18],
    [18.5, 33, 20, 10], [18.5, 51, 30, 8], [41.5, 33, 40, 12],
    [18.5, 51, 1000, 1000], [18.5, 51, 14, 18],
  ])
})

test('PUI1 | malformed frames, non-finite style, bad IDs and cycles reject atomically', () => {
  const frame = encode(10, 20, [{kind: row}, {}])
  run(frame)
  run(frame.subarray(0, 15), 1)
  run(frame.subarray(0, -1), 1)
  run(frame, 1, 360465)
  run(encode(1, 1, []), 1)
  run(Buffer.from(frame).fill(0, 0, 4), 1)
  run(encode(Infinity, 1, [{}]), 2)
  run(encode(0, -1, [{}]), 2)
  for (const invalid of [
    { width: -2 }, { minHeight: -1 }, { maxHeight: -2 }, { top: -1_000_001 },
    { intrinsicWidth: NaN }, { paddingTop: -1 }, { minWidth: 8, maxWidth: 7 },
    { gap: Infinity }, { grow: -1 }, { align: 1.5 }, { justify: 4 }, { kind: 5 }, { absolute: 2 },
  ]) run(encode(10, 20, [{ kind: row }, invalid]), 2)
  for (const nodes of [
    [{ parent: 0 }], [{ id: 0 }], [{ kind: column }, { id: 1 }],
    [{ kind: row }, { parent: 1 }], [{ kind: row }, { parent: 2 }, {}],
    [{ kind: stack }, { parent: 0xffffffff }], [{}, {}],
  ]) run(encode(10, 20, nodes), 3)
})

test('PUI1 | full input capacity and depth limit with a separate live RSC2 surface', t => {
  const vectors = JSON.parse(readFileSync(new URL('../../../docs/scene-v2-vectors.json', import.meta.url)))
  const bytes = Buffer.from(vectors.packets.first.replaceAll(' ', ''), 'hex')
  const slots = backends.map(api => {
    const slot = api.rsc_create(41, 3)
    assert.ok(slot)
    t.after(() => api.rsc_destroy(slot))
    api.bytes(api.rsc_input(slot), bytes.length).set(bytes)
    assert.equal(api.rsc_stage(slot, bytes.length, 1), 0)
    return slot
  })
  const full = [{ kind: row }, ...Array.from({ length: 4095 }, () => ({width: 1, height: 1}))]
  assert.deepEqual(layout(4095, 1, full).at(-1), [4094, 0, 1, 1])
  const deep = Array.from({ length: 128 }, (_, i) =>
    ({ kind: column, parent: i ? i-1 : 0xffffffff, paddingTop: 1 }))
  assert.deepEqual(layout(0, 128, deep).at(-1), [0, 127, 0, 1])
  run(encode(10, 10, [...deep, {parent: 127}]), 4)
  const excess = encode(1, 1, [{}])
  excess.writeUInt32LE(4097, 4)
  run(excess, 4)
  for (const [index, api] of backends.entries()) {
    const slot = slots[index]
    assert.equal(api.rsc_activate(slot, 1), 0)
    assert.equal(api.rsc_hit(slot, 1, 15, 15), 9)
  }
})

test('PUI1 | seeded mixed trees keep finite, reproducible f32 boxes across resizes', () => {
  let seed = 0x50554931
  function random(n) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return Math.floor(seed * n / 2 ** 32)
  }
  for (let iteration = 0; iteration < 48; iteration++) {
    const parents = [0]
    const nodes = [{ kind: 1 + random(3), align: random(4), justify: random(4) }]
    for (let i = 1; i < 96; ++i) {
      const kind = random(2) ? 0 : 1 + random(3)
      nodes.push({
        parent: parents[random(parents.length)], kind, absolute: Number(random(8) === 0),
        grow: random(4) / 3, gap: random(4), justify: random(4), align: random(4),
        left: random(40) - 20, top: random(40) - 20,
        intrinsicWidth: random(320) / 7, intrinsicHeight: random(160) / 7,
        paddingLeft: random(12) / 5, paddingBottom: random(20) / 3,
        width: random(4) ? -1 : random(60), maxWidth: random(4) ? -1 : 60,
        minHeight: random(12), maxHeight: random(4) ? -1 : 40,
      })
      if (kind) parents.push(i)
    }
    const reference = layout(720, 420, nodes)
    for (const [x, y, w, h] of reference) {
      assert.ok([x, y, w, h].every(Number.isFinite) && w >= 0 && h >= 0)
    }
    layout(240, 140, nodes)
    assert.deepEqual(layout(720, 420, nodes), reference)
  }
})
