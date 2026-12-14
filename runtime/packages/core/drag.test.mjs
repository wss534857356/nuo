import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { fromWasm, loadWasm } from './wasm.ts'

const outputDir = process.env.NUO_CORE_OUT || process.env.PAPER_CORE_OUT || fileURLToPath(new URL('../../build/unified/', import.meta.url))
const bytes = readFileSync(join(outputDir, 'scene.wasm'))
const module = new WebAssembly.Module(bytes)
assert.deepEqual(WebAssembly.Module.imports(module), [])
const wasm = new WebAssembly.Instance(module).exports
const browser = fromWasm(bytes).drag
const hosts = [{
  ...wasm, view: (ptr, size) => new Uint8Array(wasm.memory.buffer, ptr, size),
}]
if (!process.argv.includes('--web')) {
  const { default: koffi } = await import('koffi')
  const ext = { win32: 'dll', darwin: 'dylib' }[process.platform] ?? 'so'
  const lib = koffi.load(join(outputDir, 'scene.' + ext))
  hosts.push({
    pdg_input: lib.func('void* pdg_input(void)'),
    pdg_output: lib.func('void* pdg_output(void)'),
    pdg_begin: lib.func('int pdg_begin(uint32_t)'),
    pdg_move: lib.func('int pdg_move(float, float)'),
    pdg_end: lib.func('void pdg_end(void)'),
    view: (ptr, size) => new Uint8Array(koffi.view(ptr, size)),
  })
}

function encode(edges, vertical = false, span = 400) {
  const packet = Buffer.alloc(52 + edges.length * 28)
  packet.write('PDG1')
  packet.writeUInt32LE(edges.length, 4)
  packet.writeUInt32LE(Number(vertical), 8)
  ;[span, 20, 40, 25, 0, 100, 0, 150, 100, 200].forEach((n, i) => packet.writeFloatLE(n, 12 + 4*i))
  edges.forEach(([x0, y0, x1, y1, out, arrival, start], i) => {
    const p = 52 + i*28
    const coords = vertical ? [y0, x0, y1, x1] : [x0, y0, x1, y1]
    coords.forEach((n, j) => packet.writeFloatLE(n, p + 4*j))
    packet.writeInt32LE(out, p+16)
    packet.writeInt32LE(arrival, p+20)
    packet.writeUInt32LE(start, p+24)
  })
  return packet
}

let resultLength = 0
function begin(packet) {
  resultLength = 8 + packet.readUInt32LE(4) * 96
  for (const host of hosts) {
    const input = host.view(host.pdg_input(), packet.length)
    input.set(packet)
    assert.equal(host.pdg_begin(packet.length), 0)
    input.fill(0xff) // next move must not borrow the caller's packet
  }
  const unaligned = Buffer.concat([Buffer.of(42), packet, Buffer.of(42)])
  assert.equal(browser.begin(unaligned.subarray(1, -1)), 0)
}

function move(x, y) {
  const scratch = Buffer.alloc(resultLength + 2, 42)
  const target = scratch.subarray(1, -1)
  assert.equal(browser.move(x, y, target), 0)
  assert.equal(scratch[0], 42)
  assert.equal(scratch.at(-1), 42)
  for (const host of hosts) {
    assert.equal(host.pdg_move(x, y), 0)
    const out = host.view(host.pdg_output(), resultLength)
    assert.deepEqual(Buffer.from(out), target, 'DLL, raw Wasm and BrowserCore.drag must match byte for byte')
  }
  return Array.from({length: resultLength / 4}, (_, i) => target.readFloatLE(i * 4))
}

function record(detour, points, vertical = false) {
  const pairs = points.flatMap(([x, y]) => vertical ? [y, x] : [x, y])
  return [detour, 0, ...pairs, ...Array(22 - pairs.length).fill(0)].map(Math.fround)
}

for (const vertical of [false, true]) {
  test('PDG1 | both moving endpoints and arrow orientation, vertical=' + vertical, () => {
    begin(encode([[20, 40, 200, 90, 1, 1, 1], [20, 40, 200, 90, -1, -1, 0]], vertical))
    const [dx, dy] = vertical ? [2, 15] : [15, 2]
    const values = move(100+dx, 200+dy)
    assert.deepEqual(values, [dx, dy, ...record(0, [
      [41, 42], [112.52, 42], [118.48, 90], [190, 90],
      [183, 85], [190, 90], [183, 95],
    ], vertical), ...record(1, [
      [14, 40], [6, 40], [6, 4], [14, 4], [225, 4], [253, 4], [253, 92], [225, 92],
      [232, 87], [225, 92], [232, 97],
    ], vertical)])
  })
}

test('PDG1 | gap and cross-axis thresholds, direct route clears old detour tail', () => {
  begin(encode([[30, 80, 60, 150, 1, 1, 0]]))
  assert.equal(move(100, 200)[2], 0) // exactly 14 along the flow
  assert.deepEqual(move(99, 200).slice(2), record(1, [
    [36, 80], [64, 80], [64, 44], [36, 44], [49, 44], [21, 44], [21, 150], [49, 150],
    [42, 145], [49, 150], [42, 155],
  ]))
  assert.equal(move(99, 201)[9], 115.5) // room to pass between the two boxes
  const direct = move(100, 200)
  assert.equal(direct[2], 0)
  assert.deepEqual(direct.slice(-8), Array(8).fill(0))
  begin(encode([[100, 200, 110, 0, 1, -1, 1]], false, 180))
  assert.deepEqual(move(100, 200).slice(2), record(0, [
    [106, 200], [175, 200], [175, 0], [120, 0], [127, -5], [120, 0], [127, 5],
  ]))
})

test('PDG1 | no links, clamped pointer delta, repeatable reverse motion and explicit end', () => {
  begin(encode([]))
  assert.deepEqual(move(-500, 1000), [-40, 125])
  assert.deepEqual(move(500, -1000), [60, -25])
  assert.deepEqual(move(102.25, 199.75), [2.25, -.25])
  assert.deepEqual(move(100, 200), [0, 0])
  for (const host of hosts) {
    host.pdg_end()
    host.pdg_end()
    assert.equal(host.pdg_move(100, 200), 3)
  }
  browser.end()
  assert.equal(browser.move(0, 0, new Uint8Array(8)), 3)
})

test('PDG1 | bad input or pointer always invalidates the previous gesture', () => {
  const good = encode([[10, 20, 70, 40, 1, 1, 1]])
  const edit = (offset, value, type = 'UInt32') => {
    const copy = Buffer.from(good)
    copy['write' + type + 'LE'](value, offset)
    return copy
  }
  const bad = [
    [good.subarray(0, 51), 1], [good.subarray(0, -1), 1], [edit(0, 0), 1], [edit(4, 4097), 4],
    [edit(8, 2), 2], [edit(12, 0), 2], [edit(16, -1, 'Float'), 2],
    [edit(28, 41, 'Float'), 2], [edit(40, 24, 'Float'), 2],
    [edit(68, 0), 2], [edit(72, 2), 2], [edit(76, 2), 2],
  ]
  for (let i = 12; i <= 64; i += 4) bad.push([edit(i, NaN, 'Float'), 2])
  for (const [packet, code] of bad) {
    begin(good)
    move(99, 199)
    for (const host of hosts) {
      host.view(host.pdg_input(), packet.length).set(packet)
      assert.equal(host.pdg_begin(packet.length), code)
      assert.equal(host.pdg_move(99, 199), 3)
      assert.ok(host.view(host.pdg_output(), 104).every(n => n === 0))
    }
    assert.equal(browser.begin(packet), code)
    assert.equal(browser.move(99, 199, new Uint8Array(104)), 3)
  }
  for (const [x, y] of [[NaN, 10], [0, -Infinity], [1000001, 1]]) {
    begin(good)
    for (const host of hosts) {
      assert.equal(host.pdg_move(x, y), 2)
      assert.equal(host.pdg_move(0, 0), 3)
    }
    assert.equal(browser.move(x, y, new Uint8Array(104)), 2)
    assert.equal(browser.move(0, 0, new Uint8Array(104)), 3)
  }
})

test('PDG1 | full 4096-edge packet, no overrun, no stale direct-route points', () => {
  const edges = Array.from({ length: 4096 }, (_, i) =>
    [i*.25, i%53, 512-i*.125, i%179, i&1 ? -1 : 1, i&2 ? -1 : 1, (i>>2)&1])
  const packet = encode(edges, true, 1140)
  assert.equal(packet.byteLength, 114740)
  begin(packet)
  const first = move(123.25, 198.5)
  assert.equal(first.length, 393224/4)
  assert.ok(first.every(Number.isFinite))
  move(190, 100)
  assert.deepEqual(move(123.25, 198.5), first)
  for (const host of hosts) {
    assert.equal(host.pdg_begin(packet.length + 1), 1)
    assert.equal(host.pdg_move(100, 200), 3)
  }
  assert.equal(browser.begin(new Uint8Array(packet.length + 1)), 1)
  assert.equal(browser.move(100, 200, new Uint8Array(393224)), 3)
})

test('PDG1 | both Wasm bindings reject mismatched output lengths and isolate gesture state', async () => {
  const other = (await loadWasm(Uint8Array.from(bytes).buffer)).drag
  assert.equal(other.begin(encode([])), 0)
  for (const size of [0, 7, 9, 104]) {
    const out = new Uint8Array(size).fill(42)
    assert.equal(browser.begin(encode([])), 0)
    assert.equal(browser.move(0, 0, out), 1)
    assert.ok(out.every(n => n === 42))
    assert.equal(browser.move(0, 0, new Uint8Array(8)), 3)
  }
  const out = new Float32Array(2)
  assert.equal(other.move(102, 198, new Uint8Array(out.buffer)), 0)
  assert.deepEqual([...out], [2, -2])
  other.end()
})
