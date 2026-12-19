import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const culled=process.argv.includes('--culled')
const playground=process.argv.includes('--playground')
const output=playground?'build/playground/':'build/'
const prefix=culled?'culled-':''
const runtime = resolve('../../../runtime')
const flow = resolve(runtime, '../example/react/flowboard')
const original = await readFile(resolve(flow, 'App.tsx'), 'utf8')
const sha = data => createHash('sha256').update(data).digest('hex')
const card = src => src.slice(src.indexOf('function Card('), src.indexOf('export default function Flowboard'))
assert.match(card(original), /<DragArea/)
await mkdir(output, {recursive:true})

// Only initialize more graph data and extend the coordinate ranges. Every
// original React subtree, handler, hit target, edge and reducer stays in use.
const extension = `
const count = Number(window.location.pathname.split('/').filter(Boolean).at(-1))
if (![15,100,500,1000].includes(count)) throw Error('Unsupported graph size')
const columns = 12
const rows = Math.max(5, Math.ceil(count / columns))
const board = size(1140, 740)
const originX = 570 - board.w/2 - 360
const originY = 376 - board.top - board.h/2 - 224
const rangeX = originX + 360*(columns-1) - board.pad
const rangeY = originY + 112*rows - 24
const originalCells = {a:[0,0],b:[0,4],c:[1,2],d:[2,0],e:[2,4]}
const palette = ['a','b','d','e']
function put(id,x,y) {
  // Leave one grid row clear for the board caption under the visible cells.
  initial.positions[id] = {u:(originX + 360*x - board.pad)/rangeX, v:(originY + 112*(y>=5?y+1:y) - 24)/rangeY}
}
for(const [id,[x,y]] of Object.entries(originalCells)) put(id,x,y)
// Fill the 3x5 visible cells first, then the rest in row-major order.
for(const visible of [true,false]) {
  for(let row=0;row<rows;row++) for(let col=0;col<columns;col++) {
    if (initial.order.length >= count || visible !== (col<3 && row<5)) continue
    if (Object.values(originalCells).some(([x,y])=>x===col && y===row)) continue
    const id='extra'+initial.order.length
    cards[id]=cards[palette[initial.order.length%4]]
    put(id,col,row)
    initial.order=[...initial.order,id]
  }
}
`
let transformed = original.replace('const s=size(width,height)',
  'const s={...size(width,height),rangeX,rangeY}') + extension
if(culled) {
  // Keep the full graph and original mover. The test only reads the graph
  // outside the timed interval. Card JSX, links and dispatch stay unchanged.
  transformed=transformed.replace('{graph.order.map(id=><Card',
    '{inCanvas(graph,s).map(id=><Card')
  assert.ok(transformed.includes('{inCanvas(graph,s).map(id=><Card'))
  transformed+=`
function inCanvas(graph,s) {
  globalThis.__diagnosticGraph=graph
  return graph.order.filter(id=>{
    const {x,y}=locate(graph,id,s)
    return x < s.width && y < s.bottom && x+s.w > 0 && y+s.h > 0
  })
}
`
}
assert.ok(transformed.includes('const s={...size(width,height),rangeX,rangeY}'))
assert.equal(card(transformed),card(original))
const shim = {react:'React','react/jsx-runtime':'jsx','@nuo/components':'components','@nuo/runtime':'runtime'}
const common = {
  absWorkingDir:process.cwd(),
  platform:'browser',target:'es2022',bundle:true,format:'iife',minify:true,jsx:'automatic',
  metafile:true,legalComments:'inline',define:{'process.env.NODE_ENV':'"production"'},
}
const app = await build({...common, outfile:output+prefix+'app.js', stdin:{
  contents:'import App from "./App.tsx"; globalThis.Nuo.start(App,' +
    (await readFile(resolve(flow,'app.json'),'utf8')) + ')',
  sourcefile:'benchmark.ts',loader:'ts',resolveDir:flow,
},plugins:[{
  name:'shared-business-file',
  setup(b){
    b.onResolve({filter:/^[^./]/},({path})=>Object.hasOwn(shim,path)?{path,namespace:'nuo'}:undefined)
    b.onLoad({filter:/.*/,namespace:'nuo'},({path})=>({contents:'module.exports=globalThis.Nuo.'+shim[path]}))
    b.onLoad({filter:/App\.tsx$/},({path})=>{
      assert.equal(path,resolve(flow,'App.tsx'))
      return {contents:transformed,loader:'tsx',resolveDir:flow}
    })
  },
}]})
const inputs = Object.keys(app.metafile.inputs)
assert.ok(inputs.some(f=>f.endsWith('graph.ts')))
assert.ok(!inputs.some(f=>f.includes('node_modules/')||f.includes('packages/')))

// The diagnostic always reuses the measured host binaries, never rebundles them.
if(culled) {
  if(playground) process.exit(0)
  const base=JSON.parse(await readFile('build/manifest.json','utf8'))
  assert.equal(base.original,sha(original))
  assert.equal(base.graph,sha(await readFile(resolve(flow,'graph.ts'))))
  assert.deepEqual(base.inputs,inputs)
  const manifest={...base,baseline:base.app,app:sha(await readFile('build/culled-app.js')),culled:true}
  assert.notEqual(manifest.app,base.app)
  await writeFile('build/culled-manifest.json',JSON.stringify(manifest,null,2)+'\n')
  console.log(manifest)
  process.exit(0)
}

// No platform code is patched on disk. Raise only the byte and count guards
// of the temporary host, matching the larger isolated C++ build.
const patches = new Map([
  ['core/wasm.ts', [['4096 * 88','16384 * 88'], ['4096 * 16','16384 * 16'], ['131072','524288']]],
  ['protocol/layout.ts', [['4096','16384']]],
  ['protocol/codec.ts', [['MAX_RECTS = 4096','MAX_RECTS = 16384'],['MAX_BYTES = 128','MAX_BYTES = 512']]],
  ['renderer/layout.ts', [['items.length>=4096','items.length>=16384']]],
])
const changed = []
const wide = await build({...common,entryPoints:[resolve(runtime,'packages/platform-web/main.ts')],
  outfile:output+'host-wide.js',plugins:[{
    name:'isolated-capacity-guards',
    setup(b){
      b.onLoad({filter:/\.ts$/},async({path})=>{
        for(const [name,edits] of patches) if(path===resolve(runtime,'packages',name)) {
          let source = await readFile(path,'utf8')
          for(const [a,z] of edits) {
            assert.ok(source.includes(a),'Guard changed: '+name+' '+a)
            source=source.replaceAll(a,z)
          }
          changed.push(name)
          return {contents:source,loader:'ts'}
        }
      })
    },
  }]})
assert.deepEqual(changed.sort(),[...patches.keys()].sort())
assert.ok(!Object.keys(wide.metafile.inputs).some(f=>f.includes('apps/')||f.includes('example/react/')))
if(playground) process.exit(0)
const manifest = {
  app:sha(await readFile('build/app.js')),original:sha(original),card:sha(card(original)),
  graph:sha(await readFile(resolve(flow,'graph.ts'))),inputs,
  capacityGuards:changed,wideWasm:sha(await readFile('../core/build/extended/scene.wasm')),
  wideHost:sha(await readFile('build/host-wide.js')),
  stockWasm:sha(await readFile('../build/paper/scene.wasm')),
  stockHost:sha(await readFile('../build/paper/host.js')),rnwHost:sha(await readFile('../build/rnw/host.js')),
}
await writeFile('build/manifest.json',JSON.stringify(manifest,null,2)+'\n')
console.log(manifest)
