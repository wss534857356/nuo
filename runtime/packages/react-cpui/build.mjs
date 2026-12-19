import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'

const arg = process.argv.indexOf('--app')
if (arg !== -1 && !process.argv[arg + 1]) throw Error('Expected a TSX entry after --app')
const app = arg === -1 ? null : resolve(process.argv[arg + 1])
if (app && !existsSync(app)) throw Error('Missing entry: ' + app)
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const tools = resolve('../../build/cpui-tools')
const target = resolve('../../build/cpui-target')
const out = resolve(app ? '../../dist/react-cpui-app' : '../../dist/react-cpui')
const env = { ...process.env, CARGO_TARGET_DIR: target }
if (existsSync(join(tools, 'cargo/bin/cargo.exe'))) {
  env.CARGO_HOME = join(tools, 'cargo')
  env.RUSTUP_HOME = join(tools, 'rustup')
  env.Path = join(env.CARGO_HOME, 'bin') + delimiter + process.env.Path
}
if (env.HTTPS_PROXY) {
  env.CARGO_HTTP_PROXY ??= env.HTTPS_PROXY
  env.CARGO_HTTP_MULTIPLEXING ??= 'false'
}
function run(tool, ...args) {
  const result = spawnSync(tool, args, { cwd: 'native', stdio: 'inherit', env })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(tool + ' failed with exit code ' + result.status)
}
const cargo = existsSync(join(tools, 'cargo/bin/cargo.exe')) ? join(tools, 'cargo/bin/cargo.exe') : 'cargo'
const es = { nodePaths:[resolve('../../node_modules')],bundle:true, minify:true, jsx:'automatic', define:{ 'process.env.NODE_ENV':'"production"' } }
function entry(platform) {
  const args = app ? 'App' : 'Demo, Gallery'
  const imports = app ? 'import App from '+JSON.stringify(app) :
    'import Demo from "../../../example/react-cpui/demo.tsx"; import Gallery from "../../../example/react-cpui/gallery.tsx"'
  return { stdin:{
    resolveDir:process.cwd(), loader:'tsx',
    contents:imports+'; import { start } from "./'+platform+'-demo.tsx"; start('+args+')'
  } }
}
const win = process.argv.includes('--windows')
const web = process.argv.includes('--web')
await mkdir(out, { recursive:true })

if (process.argv.includes('--test-native')) {
  run(cargo, 'test', '--locked', '--lib')
  process.exit(0)
}
if (win || (!web && process.platform === 'win32')) {
  run(cargo, 'build', '--locked', '--release', '--bin', 'react-cpui')
  await copyFile(join(target, 'release/react-cpui.exe'), join(out, 'react-cpui.exe'))
  await build({ ...es, ...entry('windows'), platform:'node', target:'node24',
    format:'cjs', outfile:join(out,'windows.cjs') })
  const start = '@echo off\r\nnode "%~dp0windows.cjs"'
  await writeFile(join(out, app ? 'start.cmd' : 'planner.cmd'), start+'\r\n')
  if (!app) await writeFile(join(out, 'gallery.cmd'), start+' --gallery\r\n')
  console.log(join(out, 'windows.cjs'))
}
if (web || !win) {
  const arch = 'wasm32-unknown-unknown'
  // Preserve the Wasm target_features section used by wasm-bindgen.
  run(cargo, 'rustc', '--locked', '--release', '--target', arch, '--lib', '--', '-Cstrip=none')
  const version = (await readFile('native/Cargo.lock','utf8')).match(/name = "wasm-bindgen"\s+version = "([^"]+)"/)[1]
  const local = join(tools, 'wasm-bindgen-' + version + '-x86_64-pc-windows-msvc', 'wasm-bindgen.exe')
  const dir = join(target,'bindings')
  run(existsSync(local)?local:'wasm-bindgen', '--target','no-modules','--out-dir',dir,'--out-name','cpui',
    join(target,arch,'release/react_cpui.wasm'))
  const [glue, wasm, template, js, license] = await Promise.all([
    readFile(join(dir,'cpui.js'),'utf8'), readFile(join(dir,'cpui_bg.wasm'),'base64'),
    readFile('page.html','utf8'), build({ ...es, ...entry('browser'), platform:'browser',
      target:'es2022', format:'iife', write:false }), readFile('fonts/Inter-LICENSE.txt','utf8'),
  ])
  const script = (glue+'\n'+js.outputFiles[0].text).replace(/<\/script/gi,'<\\/script')
  const html = template.replace('<!-- APP -->', () =>
    '<script type="text/plain" id="inter-license">'+license+'</script>'+
    '<script type="application/octet-stream" id="wasm">'+wasm+'</script><script>'+script+'</script>')
  await writeFile(join(out, 'index.html'),html)
  console.log(join(out, 'index.html'))
}
