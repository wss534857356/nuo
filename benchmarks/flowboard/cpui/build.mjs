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
  const r=spawnSync(existsSync(local)?local:name,args,{env,cwd:'native',stdio:'inherit'})
  if(r.error)throw r.error
  if(r.status!==0)throw Error('Failed to run '+name)
}
const bindings=resolve('build/bindings')
await mkdir(bindings,{recursive:true})
if(!process.argv.includes('--bundle-only')){
  const arch='wasm32-unknown-unknown'
  run('cargo/bin/cargo.exe','cargo','rustc','--release','--locked','--target',arch,'--lib','--','-Cstrip=none')
  run('wasm-bindgen-0.2.130-x86_64-pc-windows-msvc/wasm-bindgen.exe','wasm-bindgen',
    '--target','no-modules','--no-typescript','--out-dir',bindings,'--out-name','cpui',
    resolve(target,arch,'release/nuo_cpui_raster.wasm'))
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
const inputs={app:hashes.local,core:hashes.wasm,client:sha(client),canvasKit:sha(skwasm),cpui:sha(cpwasm),
  skGlue:sha(sk),cpGlue:sha(cp)}
const template=await readFile('panel.html','utf8')
const records=await readFile('results.json','utf8').then(JSON.parse,e=>{if(e.code!=='ENOENT')throw e})
const match=records&&Object.keys(inputs).every(k=>inputs[k]===records.inputs[k])
if(records&&!match)console.warn('Reference build differs from current build. Rerun the benchmark to update.')
const script=code=>'<script>'+escapeScript(code)+'</script>'
function page(backend){
  const data={core,logo,inputs,summary:records?.summary,match}
  if(!backend){
    data.cpui=cpwasm.toString('base64')
    data.sk=skwasm.toString('base64')
  }
  // Only the offline demo embeds both libraries. Benchmark pages fetch a
  // single binary after launch, avoiding a retained base64 string per engine.
  const content=(backend==='sk'?'':script(cp))+(backend==='cpui'?'':script(sk))+
    '<script type="application/json" id="assets">'+JSON.stringify(data).replaceAll('<','\\u003c')+'</script>'+script(client)
  if(!template.includes('<!-- BUNDLE -->'))throw Error('Missing bundle slot')
  return template.replace('<!-- BUNDLE -->',()=>content)
}
await Promise.all([
  writeFile('build/index.html',page()), writeFile('build/cpui.html',page('cpui')),
  writeFile('build/sk.html',page('sk')),writeFile('build/sk.wasm',skwasm),
  copyFile('build/bindings/cpui_bg.wasm','build/cpui.wasm'),
  copyFile(resolve(web,'THIRD-PARTY-NOTICES.txt'),'build/THIRD-PARTY-NOTICES.txt'),
  copyFile(resolve(runtime,'packages/react-cpui/fonts/Inter-LICENSE.txt'),'build/Inter-LICENSE.txt')
])
console.log(new URL('build/index.html',import.meta.url).href,inputs)
