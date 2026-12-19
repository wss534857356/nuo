import {build} from 'esbuild'
import {existsSync} from 'node:fs'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
await mkdir('build',{recursive:true})
if(!process.argv.includes('--bundle-only')){
  for(const args of [['../core/build.mjs'],['../cpui/build.mjs','--bindings-only']]){
    execFileSync(process.execPath,args,{stdio:'inherit'})
  }
}
const runtime=resolve('../../../runtime/node_modules')
const read=f=>readFile(f,'utf8')
async function bundle(name,globalName){
  // Isolate the 16:9 demo from the byte-verified benchmark bundles.
  const presentation={name:'presentation',setup(b){
    b.onLoad({filter:/[\\/]model\.js$/},async({path})=>{
      if(path!==resolve('model.js'))return
      const source=await read(path)
      const old='W=1140,H=740,CW=216,CH=90,DX=258,DY=124'
      if(!source.includes(old))throw Error('Check board dimensions before recording')
      return {contents:source.replace(old,'W=1920,H=1080,CW=216,CH=90,DX=256,DY=144')}
    })
  }}
  const result=await build({
    absWorkingDir:process.cwd(),entryPoints:[name==='cards'?'../../../example/ten-k/cards.js':name+'.js'],nodePaths:[runtime],alias:{react:resolve(runtime,'react')},
    format:'iife',globalName,bundle:true,write:false,minify:true,target:'es2022',
    define:{'process.env.NODE_ENV':'"production"'},plugins:name==='cards'?[presentation]:[]
  })
  return result.outputFiles[0].text
}
const client=await bundle('client'),pixi=await bundle('pixi','LargePixi')
const panel=await read('panel.html')
const base='../cpui/build/'
const assets={core:await readFile('../core/build/extended/scene.wasm'),font:await readFile(base+'Board.ttf')}
const glue={}
for(const name of ['glyphs','rustgpu','wgpu']){
  glue[name]=await read(base+'bindings/'+name+'.js')
  assets[name]=await readFile(base+'bindings/'+name+'_bg.wasm')
}
const notices=await read(base+'Board-OFL.txt')+'\n'+await read('../node_modules/pixi.js/LICENSE')
const sha=s=>createHash('sha256').update(s).digest('hex')
const inputs={pixiVersion:JSON.parse(await read('../node_modules/pixi.js/package.json')).version}
for(const [k,v] of Object.entries({...assets,client,pixi}))inputs[k]=sha(v)
const report=existsSync('results.json')?JSON.parse(await read('results.json')):null
const tags=s=>'<script>'+s.replace(/<\/script/gi,'<\\/script')+'</script>\n'
for(const name of ['rustgpu','wgpu','pixi','index']){
  const has=key=>name==='index'||key===name||key==='glyphs'||key==='font'||key==='core'
  const data={inputs}
  for(const [key,bytes] of Object.entries(assets))if(has(key))data[key]=bytes.toString('base64')
  if(name==='index'&&report?.status==='passed'&&Object.keys(inputs).every(k=>report.inputs[k]===inputs[k])){
    data.summary=report.summary
  }
  const content='<script type="text/plain" id="licenses">'+notices+'</script>\n'+
    Object.keys(glue).filter(has).map(k=>tags(glue[k])).join('')+(has('pixi')?tags(pixi):'')+
    tags('window.payload='+JSON.stringify(data))+tags(client)
  const page=panel.replace('<!-- BUNDLE -->',()=>content)
  await writeFile('build/'+name+'.html',page)
  console.log(name,page.length,'bytes',data.summary?'including results':'')
}
const cards=await bundle('cards')
const payload=Object.fromEntries(['core','font','glyphs','rustgpu'].map(k=>[k,assets[k].toString('base64')]))
const scripts=tags(glue.glyphs)+tags(glue.rustgpu)+tags('window.payload='+JSON.stringify(payload))+tags(cards)
await writeFile('build/cards.html',(await read('../../../example/ten-k/cards.html')).replace('<!-- BUNDLE -->',
  ()=>'<script type="text/plain" id="licenses">'+notices+'</script>'+scripts))
