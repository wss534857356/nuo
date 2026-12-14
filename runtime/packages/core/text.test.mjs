import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { fromWasm, loadWasm } from './wasm.ts'

const out = process.env.NUO_CORE_OUT || process.env.PAPER_CORE_OUT || fileURLToPath(new URL('../../build/unified/', import.meta.url))
const bytes = readFileSync(join(out, 'scene.wasm'))
const module = new WebAssembly.Module(bytes)
assert.deepEqual(WebAssembly.Module.imports(module), [])
const wasm = new WebAssembly.Instance(module).exports
const browser = fromWasm(bytes)
const hosts = [{ ...wasm, view: (ptr, size) => new Uint8Array(wasm.memory.buffer, ptr, size) }]
if (!process.argv.includes('--web')) {
  const { default: koffi } = await import('koffi')
  const ext = { win32: 'dll', darwin: 'dylib' }[process.platform] ?? 'so'
  const lib = koffi.load(join(out, 'scene.' + ext))
  hosts.push({
    ptx_input: lib.func('void* ptx_input(void)'),
    ptx_output: lib.func('void* ptx_output(void)'),
    ptx_layout: lib.func('int ptx_layout(uint32_t)'),
    view: (ptr, size) => new Uint8Array(koffi.view(ptr, size)),
  })
}

const soft = 1, space = 2, hard = 4, forbidden = 8, gap = 16
const ellipse = 1, wrap = 2
const nl = [0, hard], sp = [2, soft | space | gap]

function packet(tokens, { width = 10, height = 12, cap = 0, ellipsis = 3, flags = wrap, align = 0 } = {}) {
  const b = Buffer.alloc(32 + tokens.length * 8)
  b.write('PTX1')
  b.writeUInt32LE(tokens.length, 4)
  b.writeFloatLE(width, 8)
  b.writeFloatLE(height, 12)
  b.writeUInt32LE(cap, 16)
  b.writeFloatLE(ellipsis, 20)
  b.writeUInt32LE(flags, 24)
  b.writeUInt32LE(align, 28)
  tokens.forEach((t, i) => {
    const [advance, mask] = Array.isArray(t) ? t : [t, 0]
    b.writeFloatLE(advance, 32 + i * 8)
    b.writeUInt32LE(mask, 36 + i * 8)
  })
  return b
}

// Compare the actual C ABI with the JS binding, including nonzero offsets.
function run(tokens, options = {}) {
  const input = packet(tokens, options)
  const source = Buffer.concat([Buffer.of(42), input, Buffer.of(42)])
  const storage = Buffer.alloc(2 + 16 + 24 * (tokens.length+1), 42)
  const result = storage.subarray(1, -1)
  assert.equal(browser.text(source.subarray(1, -1), result), 0)
  const count = result.readUInt32LE(0)
  assert.ok(count >= 1 && count <= tokens.length+1)
  const used = 16 + count * 24
  assert.equal(storage[0], 42)
  assert.equal(storage.at(-1), 42)
  for (const host of hosts) {
    host.view(host.ptx_input(), input.length).set(input)
    assert.equal(host.ptx_layout(input.length), 0)
    assert.deepEqual(Buffer.from(host.view(host.ptx_output(), used)), result.subarray(0, used))
  }
  const lines = Array.from({ length: count }, (_, i) => {
    const p = 16 + 24*i
    return [result.readUInt32LE(p), result.readUInt32LE(p+4), result.readFloatLE(p+8),
      result.readFloatLE(p+12), result.readFloatLE(p+16), result.readUInt32LE(p+20)]
  })
  return { lines, height: result.readFloatLE(4), truncated: result.readUInt32LE(8), max: result.readFloatLE(12) }
}

test('PTX1 | preserve empty, adjacent and trailing hard lines with exclusive grapheme ranges', () => {
  assert.deepEqual(run([]), {lines: [[0, 0, 0, 0, 0, 0]], height: 12, truncated: 0, max: 0})
  assert.deepEqual(run([sp, nl, nl, sp, 5, sp, nl], {height: 12.5}), {
    lines: [[0, 0, 0, 0, 0, 0], [2, 2, 0, 0, 0, 0], [4, 5, 5, 0, 0, 0], [7, 7, 0, 0, 0, 0]],
    height: 50, truncated: 0, max: 5,
  })
  assert.equal(run([5, 5, sp, sp], { flags: ellipse }).truncated, 0)
})

test('PTX1 | preferred spaces, overlong words and indivisible punctuation groups', () => {
  const ranges = tokens => run(tokens).lines.map(line => line.slice(0, 3))
  assert.deepEqual(ranges([3, 3, sp, 2, 3]), [[0, 2, 6], [3, 5, 5]])
  assert.deepEqual(ranges([5, 5, sp, sp, 4, 4, 4]), [[0, 2, 10], [4, 6, 8], [6, 7, 4]])
  assert.deepEqual(ranges([4, 4, 4, 4, 4]), [[0, 2, 8], [2, 4, 8], [4, 5, 4]])
  assert.deepEqual(ranges([[5, soft], [5, forbidden], [5, soft], 5]), [[0, 1, 5], [1, 3, 10], [3, 4, 5]])
  assert.deepEqual(ranges([5, [5, forbidden], 5]), [[0, 1, 5], [1, 3, 10]])
  assert.deepEqual(ranges(Array(3).fill([4, forbidden])), [[0, 2, 8], [2, 3, 4]])
})

test('PTX1 | center, right and justified alignment exclude trailing and final gaps', () => {
  assert.deepEqual(run([3, 4], {align: 1}).lines[0], [0, 2, 7, 1.5, 0, 0])
  assert.deepEqual(run([3, 4], {align: 2}).lines[0], [0, 2, 7, 3, 0, 0])
  assert.deepEqual(run([4, sp, 4, sp, 4], {width: 12.5, align: 3}), {
    lines: [[0, 3, 10, 0, 2.5, 0], [4, 5, 4, 0, 0, 0]], height: 24, truncated: 0, max: 12.5,
  })
  const cjk = [3, soft | gap]
  assert.deepEqual(run([cjk, cjk, cjk, cjk, nl, cjk], {align: 3}).lines,
    [[0, 3, 9, 0, .5, 0], [3, 4, 3, 0, 0, 0], [5, 6, 3, 0, 0, 0]])
  assert.deepEqual(run([4, 4, 4], {align: 3}).lines[0], [0, 2, 8, 0, 0, 0])
})

test('PTX1 | nowrap still honors explicit newlines, caps reserve complete ellipses', () => {
  assert.deepEqual(run([5, 5, 5, nl, 4], {flags: 0}), {
    lines: [[0, 2, 10, 0, 0, 0], [4, 5, 4, 0, 0, 0]], height: 24, truncated: 1, max: 10,
  })
  assert.deepEqual(run([5, 5, 5], {width: 13, flags: ellipse}).lines, [[0, 2, 13, 0, 0, 1]])
  assert.deepEqual(run([5, 5], {width: 3, flags: ellipse}).lines, [[0, 0, 3, 0, 0, 1]])
  assert.deepEqual(run([1, 1, 1], {width: 2, flags: ellipse}).lines, [[0, 2, 2, 0, 0, 0]])
  assert.deepEqual(run([4, 4, nl], {width: 12.5, align: 2, cap: 1, flags: wrap | ellipse}), {
    lines: [[0, 2, 11, 1.5, 0, 1]], height: 12, truncated: 1, max: 11,
  })
  assert.deepEqual(run([5, 5, 5, 5, 5], {cap: 2, flags: wrap | ellipse}).lines,
    [[0, 2, 10, 0, 0, 0], [2, 3, 8, 0, 0, 1]])
  assert.deepEqual(run([3, sp, 4, 4], {cap: 1, flags: wrap | ellipse}).lines, [[0, 1, 6, 0, 0, 1]])
  assert.equal(run([5, 5], {cap: 1, flags: wrap | ellipse}).truncated, 0)
})

test('PTX1 | fit tolerance is exactly 1/64 DIP for positive budgets, never proportional', () => {
  // Example font metrics for “75% · React”: WPF can measure 81.0033 and Canvas 81.
  for (const end of [12, 12.0033, 12.015625]) {
    const text = [7,7,7,[3,19],2,[3,19],10,10,10,10,end]
    for (const align of [0, 1, 2, 3]) {
      const result = run(text, {width: 81, align})
      assert.equal(result.truncated, 0)
      assert.equal(result.lines.length, 1)
      assert.deepEqual(result.lines[0].slice(3), [0, 0, 0])
      assert.ok(Math.abs(result.lines[0][2] - (69+end)) < .00001)
    }
  }
  assert.equal(run([40, 41.016], {width: 81}).lines.length, 2)
  assert.equal(run([50000, 50000.03125], {width: 100000}).lines.length, 2)
  assert.equal(run([[40,17], [41.0033,17], 55], {width: 81, align: 3}).lines[0][4], 0)
  const zero = run([.001, .001], {width: 0})
  assert.equal(zero.lines.length, 2)
  assert.equal(zero.max, 0)
  assert.equal(zero.truncated, 1)
  assert.deepEqual(run([12, 4], {width: 5, align: 2}), {
    lines: [[0,1,12,0,0,0],[1,2,4,1,0,0]], height: 24, truncated: 1, max: 5,
  })
})

test('PTX1 | malformed frames and corrupted final tokens do not overwrite prior results', () => {
  const good = packet([2, nl, 5])
  run([2, nl, 5])
  const cases = [
    [good.subarray(0, 31), 1], [good.subarray(0, -1), 1], [Buffer.from(good).fill(0, 0, 4), 1],
    [packet([4], {width: -1}), 2], [packet([1], {height: 0}), 2], [packet([0], {ellipsis: NaN}), 2],
    [packet([1], {flags: 4}), 2], [packet([1], {align: 4}), 2], [packet([1], {height: Infinity}), 2],
    [packet([1, 2, -1]), 2], [packet([1, 2, NaN]), 2], [packet([1, 2, [3, hard]]), 2],
    [packet([1, 2, [3, 32]]), 2], [packet([1000001]), 2],
  ]
  const over = Buffer.from(good)
  over.writeUInt32LE(16385, 4)
  cases.push([over, 4])
  for (const host of hosts) {
    const output = host.view(host.ptx_output(), 393256)
    const old = Buffer.from(output)
    assert.equal(host.ptx_layout(131105), 4)
    for (const [frame, code] of cases) {
      host.view(host.ptx_input(), frame.length).set(frame)
      assert.equal(host.ptx_layout(frame.length), code)
      assert.deepEqual(Buffer.from(output), old)
    }
  }
})

test('PTX1 | Wasm bindings enforce exact capacity before writes; maximum hard-break count fits', async () => {
  const full = run(Array(16384).fill(nl))
  assert.equal(full.lines.length, 16385)
  assert.equal(full.height, 12*16385)
  assert.deepEqual(full.lines.at(-1), [16384, 16384, 0, 0, 0, 0])
  const other = await loadWasm(Uint8Array.from(bytes).buffer)
  for (const core of [browser, other]) {
    const data = packet([5, 5])
    for (const size of [0, 40, 87, 89, 393256]) {
      const result = new Uint8Array(size).fill(42)
      assert.equal(core.text(data, result), 1)
      assert.ok(result.every(n => n === 42))
    }
    const output = Buffer.alloc(88, 42)
    assert.equal(core.text(Buffer.alloc(131105), output), 4)
    assert.equal(core.text(packet([nl, NaN]), output), 2)
    assert.ok(output.every(n => n === 42))
    assert.equal(core.text(data, output), 0)
    assert.equal(output.readUInt32LE(), 1)
    assert.equal(output.readFloatLE(24), 10)
  }
})
