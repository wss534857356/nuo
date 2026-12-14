import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const here = fileURLToPath(new URL('.', import.meta.url))
const out = fileURLToPath(new URL('../build/port/', import.meta.url))
const zig = process.env.ZIG || fileURLToPath(new URL('../../../runtime/build/compiler/ziglang/zig.exe', import.meta.url))
const pkg = fileURLToPath(new URL('../node_modules/@chenglou/pretext/', import.meta.url))
assert.equal(JSON.parse(readFileSync(join(pkg, 'package.json'))).version, '1.0.0')
assert.deepEqual(readFileSync(join(here, 'LICENSE.pretext')), readFileSync(join(pkg, 'LICENSE')))
mkdirSync(out, {recursive:true})
const entries = ['pt_input', 'pt_output', 'pt_prepare', 'pt_walk', 'pt_release', 'pt_reset']
function compile(name, ...args) {
  execFileSync(zig, ['cc', '-std=c++17', '-O3', '-Wall', '-Wextra', '-Werror', '-fno-exceptions',
    '-fno-rtti', '-ffp-contract=off', '-s', 'pretext.cpp', ...args, '-o', join(out, name)],
    {cwd:here, stdio:'inherit', windowsHide:true})
}
compile('pretext.wasm', '-target', 'wasm32-freestanding', '-ffreestanding', '-nostdlib',
  '-mbulk-memory', '-Wl,--no-entry', '-Wl,--export-memory', ...entries.map(f => '-Wl,--export=' + f))
const module = new WebAssembly.Module(readFileSync(join(out,'pretext.wasm')))
assert.deepEqual(WebAssembly.Module.imports(module), [])
const api = new WebAssembly.Instance(module).exports
for (const f of entries) assert.equal(typeof api[f], 'function')
if (process.platform === 'win32' && !process.argv.includes('--web')) {
  compile('pretext.dll', '-target', 'x86_64-windows-gnu', '-shared')
}
console.log('Pretext 1.0.0 simple walker built, linear memory bytes:', api.memory.buffer.byteLength)
