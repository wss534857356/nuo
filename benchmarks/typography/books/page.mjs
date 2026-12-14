import {build} from 'esbuild'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {corpus,dir,sha} from './source.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const text=path=>readFile(path,'utf8')
const {meta,blocks}=await corpus()
const source=await text(dir+'pg100.txt')
const summary=JSON.parse(await text('results/summary.json'))
summary.replay=JSON.parse(await text('results/replay.json'))
const scan=JSON.parse(await text('results/web-book-wasm.json'))
const scene=await readFile('../../../runtime/dist/typography/web/scene.wasm')
const port=await readFile('../artifacts/pretext.wasm')
if(scan.hashes.scene!==sha(scene)||scan.hashes.port!==sha(port)||scan.hashes.chunks!==meta.chunksSHA256)
  throw Error('Re-run the book benchmark after rebuilding a different core or updating the source')
const entry=await build({absWorkingDir:process.cwd(),bundle:true,write:false,minify:true,format:'iife',
  target:'es2022',platform:'browser',stdin:{resolveDir:process.cwd(),contents:`
    import {createEngine,installWeb} from '../engines.js'
    installWeb('${scene.toString('base64')}','${port.toString('base64')}')
    const engines=new Map()
    window.paperAB={layout(id,opts){
      if(!engines.has(id)) engines.set(id,createEngine(id))
      const p=engines.get(id).prepare(opts)
      const value=p.layout(opts.width)
      return {...value,height:value.lines.length*opts.lineHeight,path:p.path}
    }}
    document.fonts.addEventListener('loadingdone',()=>{
      for(const engine of engines.values())engine.dispose()
      engines.clear()
    })
  `}})
const data=`
{
  const source=${JSON.stringify(source)}
  const body=source.replace(/\\r\\n?/g,'\\n')
  let start=body.indexOf('\\nTHE SONNETS\\n')+1
  const sizes=${JSON.stringify(blocks.map(b=>b.length))}
  window.bookBlocks=sizes.map(n=>{
    const s=body.slice(start,start+n)
    start+=n+1
    return s
  })
  window.bookMeta=${JSON.stringify(meta)}
  window.bookResults=${JSON.stringify(summary)}
  document.getElementById('source').href=URL.createObjectURL(new Blob([source],{type:'text/plain;charset=utf-8'}))
}`
const template=await text('playground.html')
const license=await text('../port/LICENSE.pretext')
const embed='<!--\n'+license.replaceAll('--','- -')+'\n-->\n<script>'+
  (entry.outputFiles[0].text+'\n;'+data).replace(/<\/script/gi,'<\\/script')+'</script>'
const output=template.replace('<!--BOOK_BUNDLE-->',()=>embed)
await mkdir('../../../runtime/dist',{recursive:true})
await writeFile('../../../runtime/dist/shakespeare.html',output)
console.log('Standalone shakespeare.html',Buffer.byteLength(output),'bytes')
