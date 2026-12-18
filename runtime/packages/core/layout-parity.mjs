// Run from runtime: node packages/core/layout-parity.mjs [--before DIR] [--after DIR]
// A fresh checkout can rebuild the original core from git without switching
// revisions. Alternatively, --before points at a prebuilt pair of artifacts.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import koffi from 'koffi'

const build = fileURLToPath(new URL('../../build/', import.meta.url))
const { values: args } = parseArgs({ options: {
  before: { type: 'string' },
  after: { type: 'string', default: join(build, 'unified') },
  'no-report': { type: 'boolean' },
} })
if (!args.before) {
  args.before = join(build,'layout-before')
  if (!['scene.wasm','scene.dll'].every(name=>existsSync(join(args.before,name)))) {
    const revision='46a0236d1f64c64243660cb31ccb7046b7cf0b73'
    const folder=join(args.before,'source')
    mkdirSync(folder,{recursive:true})
    for (const file of ['build.mjs','layout.cpp','layout.h','scene.cpp','scene.h','drag.cpp','drag.h','text.cpp','text.h']) {
      const bytes=execFileSync('git',['show',revision+':runtime/packages/core/'+file],{cwd:resolve(build,'..'),windowsHide:true})
      writeFileSync(join(folder,file),bytes)
    }
    const zig=join(build,'compiler/ziglang/zig.exe')
    execFileSync(process.execPath,[join(folder,'build.mjs')],{windowsHide:true,stdio:'inherit',
      env:{...process.env,NUO_CORE_OUT:args.before,ZIG:process.env.ZIG||(existsSync(zig)?zig:'zig')}})
  }
}
const maxNodes = 4096, header = 16, stride = 88, outputSize = 16 * maxNodes
const none = 0xffffffff, limit = 1_000_000, seed = 0x50554931
const record = i => header + i * stride
const sha = () => createHash('sha256')

function load(dir, target) {
  const wasm = target === 'wasm'
  const path = resolve(dir, wasm ? 'scene.wasm' : 'scene.dll')
  const binary = readFileSync(path)
  const info = { path:relative(build,path).split(sep).join('/'), sha256: sha().update(binary).digest('hex') }
  if (wasm) {
    const api = new WebAssembly.Instance(new WebAssembly.Module(binary)).exports
    return {
      info, layout: api.pui_layout,
      input: () => Buffer.from(api.memory.buffer, api.pui_input(), record(maxNodes)),
      output: () => Buffer.from(api.memory.buffer, api.pui_output(), outputSize),
    }
  }
  const lib = koffi.load(path)
  const input = lib.func('void* pui_input(void)')()
  const output = lib.func('void* pui_output(void)')()
  return {
    info, lib, address: input, layout: lib.func('int pui_layout(uint32_t)'),
    input: () => Buffer.from(koffi.view(input, record(maxNodes))),
    output: () => Buffer.from(koffi.view(output, outputSize)),
  }
}

// Intentional independent encoder: no dependency on the TS host or either solver.
function encode(width, height, nodes) {
  const buf = Buffer.alloc(record(nodes.length))
  buf.write('PUI1')
  buf.writeUInt32LE(nodes.length, 4)
  buf.writeFloatLE(width, 8)
  buf.writeFloatLE(height, 12)
  nodes.forEach((n, i) => {
    const p = record(i)
    buf.writeUInt32LE(n.id ?? i + 1, p)
    buf.writeUInt32LE(n.parent ?? (i ? 0 : none), p + 4)
    buf.writeUInt32LE(n.kind ?? 0, p + 8)
    buf.writeUInt32LE(n.absolute ?? 0, p + 12)
    const floats = [n.w ?? -1, n.h ?? -1, n.grow, ...(n.padding ?? [0, 0, 0, 0]),
      n.gap, n.align, n.justify, n.x, n.y, n.iw, n.ih, n.minW, n.minH, n.maxW ?? -1, n.maxH ?? -1]
    floats.forEach((v, j) => buf.writeFloatLE(v ?? 0, p + 16 + 4 * j))
  })
  return buf
}

function mutate(frame, offset, value, float = false) {
  const copy = Buffer.from(frame)
  if (float) copy.writeFloatLE(value, offset)
  else copy.writeUInt32LE(value, offset)
  return copy
}

function* corpus() {
  // Every triple is [description, packet, expected status], optionally followed
  // by a claimed byte count. Even invalid lengths never enlarge the memory copy.
  for (let kind = 0; kind <= 4; kind++)
    yield ['root-' + kind, encode(-0, limit, [{ id: none, kind, w: 20, maxH: 0 }]), 0]
  const mixed = [
    { kind: 1, align: 3, gap: 0.375, padding: [1, 2, 3, 4] },
    { w: 41.25, grow: 1, maxW: 42 }, { kind: 2, minW: 12, grow: 2.5, maxW: 173 },
    { kind: 3, minW: 10, grow: 4, maxW: 311, justify: 2 },
    { kind: 4, minW: 10, iw: 86.25, grow: 3 },
    { kind: 4, parent: 2, iw: 150, ih: 30 }, { kind: 4, parent: 3, iw: 224, ih: 30 },
    { kind: 4, parent: 2, w: 73, iw: 400 },
    { kind: 4, absolute: 1, x: -limit, y: limit, iw: limit, ih: 2 ** -149 },
  ]
  for (const width of [0, 103.5, 350, 713.125, limit])
    yield ['shrink-grow-' + width, encode(width, 111, mixed), 0]
  const deep = Array.from({ length: 129 }, (_, i) => ({
    parent: i ? i - 1 : none, kind: i % 3 + 1, padding: [1 / 3, 0, 0, 2 / 7],
  }))
  yield ['depth-128', encode(10, 10, deep.slice(0, 128)), 0]
  yield ['depth-129', encode(10, 10, deep), 4]
  // All IDs collide in the previous implementation's open-addressed ID table.
  const full = encode(limit, 150, Array.from({ length: maxNodes }, (_, i) => ({
    id: (i + 1) * 0x10001, kind: i ? 0 : 1, w: 1 / 3, grow: i % 5,
  })))
  yield ['capacity-4096', full, 0]
  const last = record(maxNodes - 1)
  yield ['last-duplicate', mutate(full, last, 0x10001), 3]
  yield ['last-bad-style', mutate(full, last + 84, NaN, true), 2]
  yield ['last-bad-parent', mutate(full, last + 4, maxNodes - 1), 3]

  const base = encode(75, 150, mixed)
  for (const size of [0, 1, 15, 16, base.length - 1, base.length + 1, full.length + 1, none])
    yield ['length-' + size, base, 1, size]
  for (const count of [0, 1, maxNodes, maxNodes + 1, none])
    yield ['count-' + count, mutate(base, 4, count), count > maxNodes ? 4 : 1]
  yield ['magic', mutate(base, 0, 0x32495550), 1]
  yield ['bad-root-parent', mutate(base, record(0) + 4, 0), 3]
  for (const parent of [1, 4, 5, 7, none])
    yield ['leaf-or-forward-' + parent, mutate(base, record(5) + 4, parent), 3]
  for (const offset of [8, 12]) for (const value of [NaN, -Infinity, Infinity, -1, limit + 1])
    yield ['viewport-' + offset + '-' + value, mutate(base, offset, value, true), 2]
  for (let offset = 16; offset < stride; offset += 4) {
    const bad = [NaN, Infinity, -Infinity, limit + 1, -limit - 1]
    if (offset !== 56 && offset !== 60) bad.push(-0.25)
    if (offset === 48 || offset === 52) bad.push(0.5, 4)
    for (const value of bad)
      yield ['style-' + offset + '-' + value, mutate(base, record(8) + offset, value, true), 2]
  }
  for (const axis of [0, 4]) {
    const min = mutate(base, record(8) + 72 + axis, 5, true)
    yield ['inverted-bounds-' + axis, mutate(min, record(8) + 80 + axis, 4.99, true), 2]
  }

  let state = seed
  function random(n) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor(state * n / 2 ** 32)
  }
  const fraction = () => random(513) / 7
  const auto = () => random(3) ? -1 : fraction()
  for (let i = 0; i < 512; ++i) {
    const parents = [0]
    const nodes = Array.from({ length: 2 + random(160) }, (_, j) => {
      const kind = j ? random(5) : 1 + random(3)
      const parent = j ? parents[random(parents.length)] : none
      if (j && kind >= 1 && kind <= 3) parents.push(j)
      const minW = random(31) / 3, minH = random(31) / 3
      return {
        id: Math.imul(j + 1, 0x9e3779b1) >>> 0, parent, kind, absolute: +(random(7) === 0),
        w: auto(), h: auto(), iw: fraction(), ih: fraction(), grow: random(9) / 3,
        minW, minH, maxW: random(3) ? -1 : minW + fraction(), maxH: random(3) ? -1 : minH + fraction(),
        x: fraction() - 36, y: fraction() - 36, gap: random(25) / 5,
        align: random(4), justify: random(4), padding: Array.from({ length: 4 }, () => random(17) / 7),
      }
    })
    const packet = encode(random(1024) / 5, random(1024) / 5, nodes)
    const p = record(1 + random(nodes.length - 1))
    const [offset, value, status] = [
      [0, 0, 3], [0, nodes[0].id, 3], [4, none, 3], [8, 5, 2], [12, 2, 2],
      [16 + 4 * random(18), 0x7fc00001, 2],
    ][i % 6]
    yield ['tree-' + i, packet, 0]
    yield ['mutation-' + i, mutate(packet, p + offset, value), status]
    yield ['resize-' + i, mutate(mutate(packet, 8, 1140, true), 12, 740, true), 0]
  }
}

const report = {
  seed, targets: {}, cases: 0, byStatus: [0, 0, 0, 0, 0], nodes: 0, unchangedChecks: 0,
}

function compare() {
  const hosts = []
  for (const side of ['before', 'after']) for (const target of ['wasm', 'dll']) {
    const name = side + '.' + target
    const host = load(args[side], target)
    report.targets[name] = host.info
    hosts.push({ name, ...host })
  }
  if (hosts[1].info.path !== hosts[3].info.path)
    assert.notEqual(hosts[1].address, hosts[3].address, 'Both DLL paths resolved to the same module')
  const inputs = sha(), outputs = sha()
  for (const [name, packet, status, length = packet.length] of corpus()) {
    report.current = name
    inputs.update(length + ':' + packet.length + ':').update(packet)
    let reference
    for (const host of hosts) {
      const dest = host.input()
      assert.ok(packet.length <= dest.length)
      dest.set(packet)
      const previous = status ? Buffer.from(host.output()) : null
      const code = host.layout(length)
      const where = name + ' ' + host.name
      assert.equal(code, status, where + ' status')
      if (status) {
        assert.ok(previous.equals(host.output()), where + ' changed the output on error')
        ++report.unchangedChecks
      } else {
        const bytes = host.output().subarray(0, packet.readUInt32LE(4) * 16)
        if (!reference) {
          reference = Buffer.from(bytes)
          assert.ok(bytes.subarray(8, 16).equals(packet.subarray(8, 16)), where + ' root size')
          for (let p = 0; p < bytes.length; p += 4) {
            const f = bytes.readFloatLE(p)
            assert.ok(Number.isFinite(f) && (p % 16 < 8 || f >= 0), where + ' invalid box')
          }
        } else if (!bytes.equals(reference)) {
          const offset = bytes.findIndex((b, i) => b !== reference[i])
          const field = ['x', 'y', 'width', 'height'][(offset % 16) >> 2]
          const hex = data => data.readUInt32LE(offset & ~3).toString(16).padStart(8, '0')
          assert.fail(where + ' node ' + (offset >> 4) + ' ' + field + ' bits: ' +
            hex(bytes) + ' vs before.wasm ' + hex(reference))
        }
      }
    }
    outputs.update(Buffer.from([status]))
    if (reference) {
      outputs.update(reference)
      report.nodes += reference.length / 16
    }
    ++report.byStatus[status]
    ++report.cases
  }
  delete report.current
  report.inputSha256 = inputs.digest('hex')
  report.resultSha256 = outputs.digest('hex')
  report.passed = true
}

try {
  compare()
  console.log('PUI1 parity', JSON.stringify(report, null, 2))
} catch (error) {
  report.passed = false
  report.error = error.message
  throw error
} finally {
  if (!args['no-report']) writeFileSync(join(build, 'layout-parity.json'), JSON.stringify(report, null, 2) + '\n')
}
