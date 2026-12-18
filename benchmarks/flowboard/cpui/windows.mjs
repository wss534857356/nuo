// Bundle the same local-drag React fixture and scene.wasm as the Web demo.
// The native wgpu example is built separately and sits beside windows.cjs.
import {build} from 'esbuild'
import {createCanvas,loadImage} from '@napi-rs/canvas'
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
// Decode the PNG at package time. The Node runtime needs no canvas, fonts
// or native drawing bindings to run the window.
const mark=await loadImage(logo)
const context=createCanvas(mark.width,mark.height).getContext('2d')
context.drawImage(mark,0,0)
const markData=Buffer.from(context.getImageData(0,0,mark.width,mark.height).data).toString('base64')
const inputs={app:hashes.editable,core:sha(core),logo:sha(logo),
  font:sha(await readFile(resolve(dir,'build/Board.ttf'))),glyphs:sha(await readFile(resolve(dir,'build/glyphs.wasm')))}
const app=`export function start(boardSession={}){${apps.editable}}
export const core='${core.toString('base64')}',logo={width:${mark.width},height:${mark.height},data:Buffer.from('${markData}','base64')}
export const inputs=${JSON.stringify(inputs)}`

await build({
  absWorkingDir:dir,entryPoints:['windows-host.js'],outfile:'build/windows.cjs',
  nodePaths:[resolve(runtime,'node_modules')],external:['./glyphs.cjs'],
  bundle:true,platform:'node',target:'node22',jsx:'automatic',format:'cjs',
  define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'flowboard',setup(b){
    b.onResolve({filter:/^lab:app$/},()=>({path:'app',namespace:'lab'}))
    b.onLoad({filter:/.*/,namespace:'lab'},()=>({contents:app}))
  }}]
})
console.log(resolve(dir,'build/windows.cjs'),inputs)
