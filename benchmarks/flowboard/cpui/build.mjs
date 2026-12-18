import {build} from 'esbuild'
import {existsSync} from 'node:fs'
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {resolve,delimiter} from 'node:path'
import {fixture,sha,escapeScript} from '../two-hundred/fixture.mjs'

const dir=fileURLToPath(new URL('.',import.meta.url))
process.chdir(dir)
const runtime=resolve('../../../runtime')
const crate=resolve(runtime,'nuo-renderer')
const tools=resolve(runtime,'build/cpui-tools')
const target=resolve(runtime,'build/cpui-target')
const web=resolve(runtime,'dist/flowboard/web')
const env={...process.env,CARGO_TARGET_DIR:target}
if(existsSync(resolve(tools,'cargo/bin/cargo.exe'))){
  env.CARGO_HOME=resolve(tools,'cargo')
  env.RUSTUP_HOME=resolve(tools,'rustup')
  env.Path=resolve(tools,'cargo/bin')+delimiter+process.env.Path
}
if(env.HTTPS_PROXY){
  env.CARGO_HTTP_PROXY??=env.HTTPS_PROXY
  env.CARGO_HTTP_MULTIPLEXING??='false'
}
function run(relative,name,...args){
  const local=resolve(tools,relative)
  const r=spawnSync(existsSync(local)?local:name,args,{env,cwd:crate,stdio:'inherit'})
  if(r.error)throw r.error
  if(r.status!==0)throw Error('Failed to run '+name)
}
if(process.argv.includes('--windows')){
  const dev=process.argv.includes('--dev')
  run('cargo/bin/cargo.exe','cargo','build','--locked','--features','desktop','--example','flowboard',...(dev?[]:['--release']))
  await import('./windows.mjs')
  await copyFile(resolve(target,dev?'debug':'release','examples/flowboard.exe'),'build/nuo-flowboard.exe')
  await writeFile('build/windows.cmd','@echo off\r\nnode "%~dp0windows.cjs" %*\r\n')
  console.log(resolve('build/windows.cmd'))
  process.exit(0)
}
const bindings=resolve('build/bindings')
await mkdir(bindings,{recursive:true})
if(!process.argv.includes('--bundle-only')){
  const arch='wasm32-unknown-unknown'
  for(const name of ['cpui','rustgpu','wgpu']){
    const flags=name==='cpui'?[]:['--features',name==='rustgpu'?'gpu':'wgpu']
    run('cargo/bin/cargo.exe','cargo','rustc','--release','--locked','--target',arch,'--lib',...flags,'--','-Cstrip=none')
    run('wasm-bindgen-0.2.130-x86_64-pc-windows-msvc/wasm-bindgen.exe','wasm-bindgen',
      '--target','no-modules','--no-modules-global',name+'_bindings','--no-typescript','--out-dir',bindings,'--out-name',name,
      resolve(target,arch,'release/nuo_renderer.wasm'))
  }
}
const {apps,hashes}=await fixture()
const bundle=await build({
  absWorkingDir:dir,entryPoints:['client.js'],nodePaths:[resolve(runtime,'node_modules')],
  write:false,bundle:true,platform:'browser',target:'es2022',jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'},minify:true,format:'iife',
  plugins:[{name:'flowboard',setup(b){
    b.onResolve({filter:/^lab:app$/},()=>({path:'app',namespace:'lab'}))
    b.onLoad({filter:/.*/,namespace:'lab'},()=>({contents:'export function start(){'+apps.local+'}'}))
  }}]
})
const client=bundle.outputFiles[0].text
const read=(file,enc='utf8')=>readFile(resolve(web,file),enc)
const core=await read('scene.wasm','base64'),logo=await read('assets/mark.png','base64')
const sk=await read('canvaskit.js'),cp=await readFile('build/bindings/cpui.js','utf8')
const skwasm=await readFile(resolve(web,'canvaskit.wasm'))
const cpwasm=await readFile('build/bindings/cpui_bg.wasm')
const gpu=await readFile('build/bindings/rustgpu.js','utf8')
const gpuwasm=await readFile('build/bindings/rustgpu_bg.wasm')
const wgpu=await readFile('build/bindings/wgpu.js','utf8')
const portable=await readFile('build/bindings/wgpu_bg.wasm')
const inputs={app:hashes.local,core:hashes.wasm,client:sha(client),canvasKit:sha(skwasm),cpui:sha(cpwasm),
  rustgpu:sha(gpuwasm),gpuGlue:sha(gpu),skGlue:sha(sk),cpGlue:sha(cp),
  wgpu:sha(portable),wgpuGlue:sha(wgpu)}
const template=await readFile('panel.html','utf8')
const records=await readFile('gpu-results.json','utf8').then(JSON.parse,e=>{if(e.code!=='ENOENT')throw e})
const match=records&&Object.keys(inputs).every(k=>inputs[k]===records.inputs[k])
if(records&&!match)console.warn('Reference build differs from current build. Rerun the benchmark to update.')
const script=code=>'<script>'+escapeScript(code)+'</script>'
function page(backend){
  const data={core,logo,inputs,summary:records?.summary,match}
  if(!backend){
    data.wgpu=portable.toString('base64')
    data.rustgpu=gpuwasm.toString('base64')
    data.cpui=cpwasm.toString('base64')
    data.sk=skwasm.toString('base64')
  }
  // Only the offline demo embeds all libraries. Benchmark pages fetch a
  // single binary after launch, avoiding a retained base64 string per engine.
  const glue={cpui:cp,rustgpu:gpu,sk,wgpu}
  const content=(backend?script(glue[backend]):Object.values(glue).map(script).join(''))+
    '<script type="application/json" id="assets">'+JSON.stringify(data).replaceAll('<','\\u003c')+'</script>'+script(client)
  if(!template.includes('<!-- BUNDLE -->'))throw Error('Missing bundle slot')
  return template.replace('<!-- BUNDLE -->',()=>content)
}
await Promise.all([
  writeFile('build/index.html',page()), writeFile('build/cpui.html',page('cpui')),
  writeFile('build/sk.html',page('sk')),writeFile('build/sk.wasm',skwasm),
  writeFile('build/rustgpu.html',page('rustgpu')),writeFile('build/rustgpu.wasm',gpuwasm),
  writeFile('build/wgpu.html',page('wgpu')),writeFile('build/wgpu.wasm',portable),
  copyFile('build/bindings/cpui_bg.wasm','build/cpui.wasm'),
  copyFile(resolve(web,'THIRD-PARTY-NOTICES.txt'),'build/THIRD-PARTY-NOTICES.txt'),
  copyFile(resolve(runtime,'packages/react-cpui/fonts/Inter-LICENSE.txt'),'build/Inter-LICENSE.txt')
])
console.log(new URL('build/index.html',import.meta.url).href,inputs)
