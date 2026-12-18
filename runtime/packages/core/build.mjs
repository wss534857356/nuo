import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rustLayout } from './rust-layout.mjs'

const core = fileURLToPath(new URL('.', import.meta.url))
const build = fileURLToPath(new URL('../../build/', import.meta.url))
const customOut = process.env.NUO_CORE_OUT || process.env.PAPER_CORE_OUT
const out = customOut ? resolve(customOut) : join(build, 'unified')
const webOnly = process.argv.includes('--web')
const win = process.platform === 'win32'
const localZig = join(build, 'compiler', 'ziglang', win ? 'zig.exe' : 'zig')
const entryPoints = [
  'rsc_version', 'rsc_capabilities', 'rsc_create', 'rsc_destroy', 'rsc_input',
  'rsc_stage', 'rsc_activate', 'rsc_abort', 'rsc_hit',
  'pui_input', 'pui_output', 'pui_layout',
  'pdg_input', 'pdg_output', 'pdg_begin', 'pdg_move', 'pdg_end',
  'ptx_input', 'ptx_output', 'ptx_layout',
]

function findZig() {
  if (process.env.ZIG) return process.env.ZIG
  if (existsSync(localZig)) return localZig
  try {
    execFileSync('zig', ['version'], { stdio: 'ignore' })
    return 'zig'
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    throw new Error('Set ZIG to a Zig 0.14.1 executable or install ziglang into build/compiler (see TECH.md).')
  }
}
const zig = findZig()
function compile(name, ...options) {
  const path = join(out, name)
  const layout = rustLayout(out,{wasm:name.endsWith('.wasm')})
  execFileSync(zig, [
    'cc', '-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror', '-fno-exceptions',
    '-fno-rtti', '-ffp-contract=off', '-s', 'scene.cpp', 'drag.cpp', 'text.cpp', ...layout,
    ...options, '-o', path,
  ], { cwd: core, stdio: 'inherit' })
  console.log('Built', path)
  return path
}

mkdirSync(out, { recursive: true })
const wasm = compile(
  'scene.wasm', '-target', 'wasm32-freestanding', '-ffreestanding', '-nostdlib',
  '-mbulk-memory', '-Wl,--no-entry', '-Wl,--export-memory',
  ...entryPoints.map(name => '-Wl,--export=' + name),
)
const module = new WebAssembly.Module(readFileSync(wasm))
if (WebAssembly.Module.imports(module).length !== 0) throw new Error('Unexpected Wasm import')
const instance = new WebAssembly.Instance(module)
for (const name of entryPoints) {
  if (typeof instance.exports[name] !== 'function') throw new Error('Missing export: ' + name)
}
if (instance.exports.rsc_version() !== 2 || instance.exports.rsc_capabilities() !== 15) {
  throw new Error('Unexpected RSC protocol or capabilities')
}
if (!webOnly) {
  if (win) compile('scene.dll', '-target', 'x86_64-windows-gnu', '-shared')
  else compile(process.platform === 'darwin' ? 'scene.dylib' : 'scene.so', '-shared')
}
