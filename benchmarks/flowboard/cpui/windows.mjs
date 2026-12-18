// Bundle the same local-drag React fixture and scene.wasm as the Web demo.
// The native wgpu example is built separately and sits beside windows.cjs.
import {build} from 'esbuild'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {fixture,sha} from '../two-hundred/fixture.mjs'

const dir=fileURLToPath(new URL('.',import.meta.url))
const runtime=resolve(dir,'../../../runtime')
const web=resolve(runtime,'dist/flowboard/web')
const {apps,hashes}=await fixture()
const core=await readFile(resolve(web,'scene.wasm'))
const logo=await readFile(resolve(web,'assets/mark.png'))
const inputs={app:hashes.local,core:sha(core),logo:sha(logo)}
const app=`export function start(){${apps.local}}
export const core='${core.toString('base64')}',logo='${logo.toString('base64')}'
export const inputs=${JSON.stringify(inputs)}`

await build({
  absWorkingDir:dir,entryPoints:['windows-host.js'],outfile:'build/windows.cjs',
  nodePaths:[resolve(runtime,'node_modules')],external:['@napi-rs/canvas'],
  bundle:true,platform:'node',target:'node22',jsx:'automatic',format:'cjs',
  define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'flowboard',setup(b){
    b.onResolve({filter:/^lab:app$/},()=>({path:'app',namespace:'lab'}))
    b.onLoad({filter:/.*/,namespace:'lab'},()=>({contents:app}))
  }}]
})
console.log(resolve(dir,'build/windows.cjs'),inputs)
