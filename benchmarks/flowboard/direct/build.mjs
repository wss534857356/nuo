import {build} from 'esbuild'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {fixture,sha,escapeScript} from '../two-hundred/fixture.mjs'

const dir=fileURLToPath(new URL('.',import.meta.url))
process.chdir(dir)
const runtime=resolve('../../../runtime')
const web=resolve(runtime,'dist/flowboard/web')
const read=(name,enc='utf8')=>readFile(resolve(web,name),enc)
const {apps,hashes}=await fixture()
const bundle=await build({
  absWorkingDir:dir,entryPoints:['host.js'],nodePaths:[resolve(runtime,'node_modules')],
  write:false,bundle:true,platform:'browser',target:'es2022',jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'},minify:true,globalName:'Lab',format:'iife',
  plugins:[{name:'flowboard',setup(b){
    b.onResolve({filter:/^lab:app$/},()=>({path:'app',namespace:'lab'}))
    b.onLoad({filter:/.*/,namespace:'lab'},()=>({contents:'export function start(){'+apps.local+'}'}))
  }}]
})
const library=await read('canvaskit.js')+'\n'+bundle.outputFiles[0].text
const kit=await read('canvaskit.wasm','base64')
const core=await read('scene.wasm','base64')
const logo=await read('assets/mark.png','base64')
const inputs={app:hashes.local,core:hashes.wasm,kit:sha(Buffer.from(kit,'base64')),library:sha(library)}
const records=await readFile('incremental.json','utf8').then(JSON.parse,e=>{if(e.code!=='ENOENT')throw e})
const fiber=JSON.parse(await readFile('../two-hundred/fiber.json','utf8')).summary
const data={kit,core,logo,inputs,results:records?.summary,reference:records?.backend,
  fiber:Object.fromEntries(Object.entries(fiber).map(([key,row])=>[key,row.selectionMs.median]))}
const code=await readFile('client.js','utf8')
const template=await readFile('panel.html','utf8')
if(!template.includes('<!-- BUNDLE -->'))throw Error('Missing bundle slot')
const page=template.replace('<!-- BUNDLE -->',()=>
  '<script id="lab" type="application/octet-stream">'+escapeScript(library)+'</script>'+
  '<script type="application/json" id="assets">'+JSON.stringify(data).replaceAll('<','\\u003c')+'</script>'+
  '<script>'+escapeScript(code)+'</script>')
await mkdir('build',{recursive:true})
await writeFile('build/index.html',page)
await writeFile('build/THIRD-PARTY-NOTICES.txt',await read('THIRD-PARTY-NOTICES.txt'))
console.log(new URL('build/index.html',import.meta.url).href,inputs)
