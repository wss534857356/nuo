import {build} from 'esbuild'
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
if(!process.argv.includes('--bundle-only')){
  if(!existsSync('../core/build/extended/scene.wasm'))execFileSync(process.execPath,['../core/build.mjs'],{stdio:'inherit'})
  execFileSync(process.execPath,['../cpui/build.mjs','--material-bindings'],{stdio:'inherit'})
}
const runtime=resolve('../../../runtime'),modules=resolve(runtime,'node_modules')
const fontDir=resolve(runtime,'nuo-renderer/fonts/board')
const text=f=>readFile(f,'utf8')
const base64=async f=>(await readFile(f)).toString('base64')
const data={core:await base64('../core/build/extended/scene.wasm'),font:await base64(resolve(fontDir,'Board.ttf'))}
if(!process.argv.includes('--unmeasured')&&existsSync('memory-results.json')){
  const {date,adapter,rounds,summary,finished,runs}=JSON.parse(await text('memory-results.json'))
  data.measurements={date,adapter,rounds,summary}
  if(existsSync('native-memory.json')){
    const latest=JSON.parse(await text('native-memory.json'))
    if(latest.finished>finished){
      const previous=runs.find(run=>run.key==='native')?.data[0]?.resources
      if(adapter===latest.adapter&&previous?.atlasBytes===8*1024*1024&&previous.atlasEntries===0){
        data.measurements.previous=summary.native
      }
      data.measurements.native={date:latest.date,adapter:latest.adapter,rounds:latest.rounds}
      summary.native=latest.summary.native
    }
  }
}
const script=s=>'<script>'+s.replace(/<\/script/gi,'<\\/script')+'</script>\n'
let inline=''
for(const name of ['glyphs','rustgpu','wgpu']){
  const prefix='build/material-bindings/'+name
  inline+=script(await text(prefix+'.js'))
  data[name]=await base64(prefix+'_bg.wasm')
}
const js=await build({
  absWorkingDir:process.cwd(),entryPoints:['../../../example/glass/materials.js'],format:'iife',target:'es2022',bundle:true,write:false,
  nodePaths:[modules],alias:{react:resolve(modules,'react')},
  minify:true,define:{'process.env.NODE_ENV':'"production"'}
})
const notices=await Promise.all([resolve(fontDir,'OFL.txt'),...['react','react-reconciler','scheduler'].map(n=>resolve(modules,n,'LICENSE'))].map(text))
inline+='<script type="text/plain" id="notices">'+notices.join('\n')+'</script>\n'
inline+=script('window.payload='+JSON.stringify(data))+script(js.outputFiles[0].text)
const html=(await text('../../../example/glass/materials.html')).replace('<!-- BUNDLE -->',()=>inline)
await writeFile('build/materials.html',html)
console.log(resolve('build/materials.html'))
