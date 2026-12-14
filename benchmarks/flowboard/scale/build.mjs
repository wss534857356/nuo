import {build} from 'esbuild'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {copyFile,readFile,writeFile,mkdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'

process.chdir(fileURLToPath(new URL('..',import.meta.url)))
const runtime = resolve('../../runtime')
const packages = runtime+'/packages'
const opts = {
  bundle:true,format:'iife',platform:'browser',target:'es2022',jsx:'automatic',minify:true,
  legalComments:'inline',define:{__DEV__:'false','process.env.NODE_ENV':'"production"'},
  alias:{'react':resolve('node_modules/react'),'react-dom':resolve('node_modules/react-dom'),
    '@nuo/renderer':packages+'/renderer/index.ts','@nuo/components':packages+'/components/index.tsx',
    '@nuo/platform-web':packages+'/platform-web/index.ts','@nuo/protocol':packages+'/protocol/index.ts'},
}
const html='<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,">'+
  '<style>html,body,#app{width:100%;height:100%;margin:0;overflow:hidden;background:white}#app{display:flex;position:relative;flex-direction:column}</style>'+
  '<link rel="stylesheet" href="style.css"></head><body><div id="app"></div><script src="main.js"></script></body></html>'
const sha=async p=>createHash('sha256').update(await readFile(p)).digest('hex')
function nuoTools(extended,probe,skipEqual){
  return {name:'isolated-sizing',setup(builder){
    if(skipEqual) builder.onLoad({filter:/platform-web[\\/]widgets\.ts$/},async({path})=>{
      const needle='entry.node = w\n    style(el, w)'
      const source=(await readFile(path,'utf8')).replaceAll('\r\n','\n')
      if(!source.includes(needle))throw Error('Cannot inject widget diff diagnostic')
      // Keep the production code untouched. No skipping input synchronization,
      // scene re-presentation, drag reconciliation or the outer reorder pass.
      const replacement=`entry.node = w
    if (!fresh && w.kind!=='input' && w.kind!=='scene') {
      const fields=Object.keys(w)
      if (fields.length===Object.keys(old).length && fields.every(key=>Object.is(w[key],old[key]))) return
    }
    style(el,w)`
      return {contents:source.replace(needle,replacement),loader:'ts'}
    })
    builder.onLoad({filter:/[\\/]packages[\\/](renderer|protocol|core)[\\/][^/\\]+\.ts$/}, async ({path})=>{
      let src=await readFile(path,'utf8')
      const replace=(a,b)=>{
        if(!src.includes(a)) throw Error('Stale benchmark patch: '+a)
        src=src.replace(a,b)
      }
      const file=path.replaceAll('\\','/').split('/').slice(-2).join('/')
      // Expose the same flush boundary used by the application's host.input
      // path in the test bundle, corresponding to React DOM's flushSync.
      if(file==='renderer/index.ts')replace('render(node:ReactNode){root.render(node)}',
        'event:root.event, render(node:ReactNode){root.render(node)}')
      if(extended) {
        if(file==='protocol/layout.ts')replace('nodes.length > 4096','nodes.length > 16384')
        if(file==='protocol/codec.ts') {
          replace('MAX_RECTS = 4096','MAX_RECTS = 16384')
          replace('MAX_BYTES = 128','MAX_BYTES = 512')
        }
        if(file==='core/wasm.ts') {
          replace('16 + 4096 * 88','16 + 16384 * 88')
          replace('output.length > 4096 * 16','output.length > 16384 * 16')
          replace('bytes.length > 131072','bytes.length > 524288')
        }
        if(file==='renderer/layout.ts')replace('items.length>=4096','items.length>=16384')
      }
      if(probe){
        if(file==='renderer/layout.ts'){
          replace('const items:Item[]','globalThis.phase("compute");const items:Item[]')
          replace('const code=host.core.layout(layoutPacket(records,width,height),bytes)',
            'globalThis.phase("packet");const input=layoutPacket(records,width,height);'+
            'globalThis.phase("layout",input.byteLength);const code=host.core.layout(input,bytes)')
          replace('if(code) throw','globalThis.phase("afterLayout");if(code) throw')
        }
        if(file==='core/wasm.ts'){
          replace('const status = api.pui_layout','globalThis.phase("wasm");const status = api.pui_layout')
          replace('if (status === 0)','globalThis.phase("wasmEnd");if (status === 0)')
        }
      }
      return {contents:src,loader:'ts'}
    })
  }}
}
for(const variant of ['dom','rnw','paper','extended','probe','diff']){
  const isNuo=!['dom','rnw'].includes(variant)
  const dir='build/scale/'+variant
  await mkdir(dir,{recursive:true})
  await writeFile(dir+'/index.html',html)
  await build({...opts,define:{...opts.define,IS_RNW:String(variant==='rnw'),PROBE:String(variant==='probe')},
    entryPoints:[isNuo?'scale/nuo.tsx':'scale/dom.tsx'], outfile:dir+'/main.js',
    plugins:isNuo?[nuoTools(variant==='extended',variant==='probe',variant==='diff')]:[]})
  if(isNuo){
    await copyFile(packages+'/platform-web/style.css',dir+'/style.css')
    await copyFile(variant==='extended'?'core/build/extended/scene.wasm':runtime+'/build/unified/scene.wasm',dir+'/scene.wasm')
    for(const f of ['canvaskit.js','canvaskit.wasm'])await copyFile('node_modules/canvaskit-wasm/bin/'+f,dir+'/'+f).catch(()=>
      copyFile(runtime+'/node_modules/canvaskit-wasm/bin/'+f,dir+'/'+f))
    console.log(variant,'scene.wasm',await sha(dir+'/scene.wasm'))
  }else await writeFile(dir+'/style.css','')
  console.log(variant,'main.js',await sha(dir+'/main.js'))
}
