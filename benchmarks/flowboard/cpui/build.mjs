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
if(process.argv.includes('--dx12-probe')){
  run('cargo/bin/cargo.exe','cargo','build','--release','--locked','--features','dx12-probe','--example','materials')
  await mkdir('../ten-k/build',{recursive:true})
  await copyFile(resolve(target,'release/examples/materials.exe'),'../ten-k/build/nuo-dx12-probe.exe')
  process.exit(0)
}
if(process.argv.includes('--material-window')){
  run('cargo/bin/cargo.exe','cargo','build','--release','--locked','--features','desktop','--example','materials')
  const exe=resolve(target,'release/examples/materials.exe')
  await mkdir('../ten-k/build',{recursive:true})
  await copyFile(exe,'../ten-k/build/nuo-materials.exe')
  run(exe,exe,'--check',resolve('../ten-k/build/windows-check'))
  process.exit(0)
}
const materialsOnly=process.argv.includes('--material-bindings')
const bindings=resolve(materialsOnly?'../ten-k/build/material-bindings':'build/bindings')
const arch='wasm32-unknown-unknown'
const fontPath=resolve(crate,'fonts/board')
await mkdir(bindings,{recursive:true})
function bind(name,wasm){
  run('wasm-bindgen-0.2.130-x86_64-pc-windows-msvc/wasm-bindgen.exe','wasm-bindgen',
    '--target','no-modules','--no-modules-global',name+'_bindings','--no-typescript','--out-dir',bindings,'--out-name',name,
    resolve(target,arch,'release',wasm))
}
if(!process.argv.includes('--bundle-only')){
  run('cargo/bin/cargo.exe','cargo','rustc','--release','--locked','--target',arch,'-p','nuo-glyphs','--lib','--','-Cstrip=none')
  bind('glyphs','nuo_glyphs.wasm')
}
const glyphGlue=await readFile(resolve(bindings,'glyphs.js'),'utf8')
const glyphs=await readFile(resolve(bindings,'glyphs_bg.wasm'))
const boardFont=await readFile(resolve(fontPath,'Board.ttf'))
const license=await readFile(resolve(fontPath,'OFL.txt'),'utf8')
if(!materialsOnly){
  await writeFile('build/Board-OFL.txt',license)
  await writeFile('build/Board.ttf',boardFont)
  await writeFile('build/glyphs.wasm',glyphs)
  await writeFile('build/glyphs.cjs',glyphGlue+'\nmodule.exports=glyphs_bindings;')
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
if(!process.argv.includes('--bundle-only')){
  for(const name of materialsOnly?['rustgpu','wgpu']:['cpui','rustgpu','wgpu']){
    const flags=name==='cpui'?[]:['--features',name==='rustgpu'?'gpu':'wgpu']
    run('cargo/bin/cargo.exe','cargo','rustc','--release','--locked','--target',arch,'--lib',...flags,'--','-Cstrip=none')
    bind(name,'nuo_renderer.wasm')
  }
}
if(materialsOnly||process.argv.includes('--bindings-only'))process.exit(0)
const {apps,hashes}=await fixture({paired:true})
const compile=async source=>(await build({
  absWorkingDir:dir,entryPoints:['client.js'],nodePaths:[resolve(runtime,'node_modules')],
  write:false,bundle:true,platform:'browser',target:'es2022',jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'},minify:true,format:'iife',
  plugins:[{name:'flowboard',setup(b){
    b.onResolve({filter:/^lab:app$/},()=>({path:'app',namespace:'lab'}))
    b.onLoad({filter:/.*/,namespace:'lab'},()=>({contents:'export function start(boardSession){'+source+'}'}))
  }}]
})).outputFiles[0].text
const client=await compile(apps.editable)
const pairedClient=await compile(apps.paired)
const pixiPackage=JSON.parse(await readFile('../node_modules/pixi.js/package.json','utf8'))
const pixiLicense=await readFile('../node_modules/pixi.js/LICENSE','utf8')
const pixi=(await build({absWorkingDir:dir,entryPoints:['pixi.js'],write:false,platform:'browser',
  target:'es2022',bundle:true,minify:true,format:'iife',globalName:'NuoPixi',
  define:{'process.env.NODE_ENV':'"production"'}})).outputFiles[0].text
await writeFile('build/pixi-painter.js',pixi)
const read=(file,enc='utf8')=>readFile(resolve(web,file),enc)
const core=await read('scene.wasm','base64'),logo=await read('assets/mark.png','base64')
const sk=await read('canvaskit.js'),cp=await readFile('build/bindings/cpui.js','utf8')
const skwasm=await readFile(resolve(web,'canvaskit.wasm'))
const cpwasm=await readFile('build/bindings/cpui_bg.wasm')
const gpu=await readFile('build/bindings/rustgpu.js','utf8')
const gpuwasm=await readFile('build/bindings/rustgpu_bg.wasm')
const wgpu=await readFile('build/bindings/wgpu.js','utf8')
const portable=await readFile('build/bindings/wgpu_bg.wasm')
const inputs={app:hashes.editable,core:hashes.wasm,glyphs:sha(glyphs),font:sha(boardFont),client:sha(client),canvasKit:sha(skwasm),cpui:sha(cpwasm),
  rustgpu:sha(gpuwasm),gpuGlue:sha(gpu),skGlue:sha(sk),cpGlue:sha(cp),
  wgpu:sha(portable),wgpuGlue:sha(wgpu)}
const template=await readFile('panel.html','utf8')
const pixiTemplate=await readFile('pixi-panel.html','utf8')
const pixiInputs={...inputs,app:hashes.paired,client:sha(pairedClient),pixijs:sha(pixi),pixiVersion:pixiPackage.version}
const comparison=await readFile('pixi-results.json','utf8').then(JSON.parse,e=>{if(e.code!=='ENOENT')throw e})
const records=await readFile('gpu-results.json','utf8').then(JSON.parse,e=>{if(e.code!=='ENOENT')throw e})
const match=records&&Object.keys(inputs).every(k=>inputs[k]===records.inputs[k])
if(records&&!match)console.warn('Reference build differs from current build. Rerun the benchmark to update.')
const script=code=>'<script>'+escapeScript(code)+'</script>'
function page(backend,compare=false){
  const data={core,logo,inputs:compare?pixiInputs:inputs,compare,summary:compare?comparison?.summary:records?.summary,
    match:compare?!!comparison&&Object.keys(pixiInputs).every(k=>comparison.inputs[k]===pixiInputs[k]):match,
    glyphs:glyphs.toString('base64'),font:boardFont.toString('base64')}
  if(!backend){
    data.wgpu=portable.toString('base64')
    data.rustgpu=gpuwasm.toString('base64')
    if(!compare){
      data.cpui=cpwasm.toString('base64')
      data.sk=skwasm.toString('base64')
    }
  }
  // Only the offline demo embeds all libraries. Benchmark pages fetch a
  // single binary after launch, avoiding a retained base64 string per engine.
  const glue=compare?{rustgpu:gpu,wgpu,pixi}:{cpui:cp,rustgpu:gpu,sk,wgpu}
  const html=compare?pixiTemplate:template
  const content=script(glyphGlue)+'<script type="text/plain" id="board-ofl">'+license+'</script>'+
    (compare&&(!backend||backend==='pixi')?'<script type="text/plain" id="pixi-license">'+pixiLicense+'</script>':'')+
    (backend?script(glue[backend]):Object.values(glue).map(script).join(''))+
    '<script type="application/json" id="assets">'+JSON.stringify(data).replaceAll('<','\\u003c')+'</script>'+script(compare?pairedClient:client)
  if(!html.includes('<!-- BUNDLE -->'))throw Error('Missing bundle slot')
  return html.replace('<!-- BUNDLE -->',()=>content)
}
await Promise.all([
  writeFile('build/compare-pixi.html',page(null,true)),writeFile('build/pixi.html',page('pixi',true)),
  writeFile('build/pixi-rustgpu.html',page('rustgpu',true)),writeFile('build/pixi-wgpu.html',page('wgpu',true)),
  writeFile('build/index.html',page()), writeFile('build/cpui.html',page('cpui')),
  writeFile('build/sk.html',page('sk')),writeFile('build/sk.wasm',skwasm),
  writeFile('build/rustgpu.html',page('rustgpu')),writeFile('build/rustgpu.wasm',gpuwasm),
  writeFile('build/wgpu.html',page('wgpu')),writeFile('build/wgpu.wasm',portable),
  copyFile('build/bindings/cpui_bg.wasm','build/cpui.wasm'),
  copyFile(resolve(web,'THIRD-PARTY-NOTICES.txt'),'build/THIRD-PARTY-NOTICES.txt'),
  copyFile(resolve(runtime,'packages/react-cpui/fonts/Inter-LICENSE.txt'),'build/Inter-LICENSE.txt')
])
console.log(new URL('build/index.html',import.meta.url).href,inputs)
console.log(new URL('build/compare-pixi.html',import.meta.url).href,pixiInputs.pixiVersion,pixiInputs.pixijs)
