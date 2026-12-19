import { build } from 'esbuild'
import { stylesPlugin } from './styles.mjs'
import { existsSync } from 'node:fs'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const read = path => readFile(path,'utf8')

// No per-app adapter, JSX transform or NPM package of React in the business file.
const imports = new Map([
  ['react','React'],['react/jsx-runtime','jsx'],['@nuo/components','components'],['@nuo/runtime','runtime'],
])
const inject={
  name:'shared-host',
  setup(builder) {
    builder.onResolve({filter:/^[^./]/},({path})=>{
      if(!imports.has(path)) return
      return {namespace:'nuo',path}
    })
    builder.onLoad({filter:/.*/,namespace:'nuo'},({path})=>({
      contents:'module.exports=globalThis.Nuo.'+imports.get(path)
    }))
  }
}

export async function compileApp(app,base,output,es) {
  const meta={id:app,api:1,title:app,width:900,height:700,minWidth:312,minHeight:460,
    ...(existsSync(base+'/app.json')?JSON.parse(await read(base+'/app.json')):{})}
  if(meta.id!==app || meta.api!==1 || typeof meta.title!=='string' || !meta.title ||
    ![meta.width,meta.height,meta.minWidth,meta.minHeight].every(n=>Number.isFinite(n)&&n>0) ||
    meta.width<meta.minWidth || meta.height<meta.minHeight) throw Error('Bad metadata for '+app)
  await mkdir(output,{recursive:true})
  await writeFile(output+'/app.json',JSON.stringify(meta,null,2))
  const result=await build({...es, plugins:[inject,stylesPlugin], outfile:output+'/app.js',stdin:{
    contents:'import App from "./App.tsx"; globalThis.Nuo.start(App,'+JSON.stringify(meta)+')',
    sourcefile:'bootstrap.ts',resolveDir:fileURLToPath(new URL('../'+base+'/',import.meta.url)),loader:'ts'
  }})
  const files=Object.keys(result.metafile.inputs)
  for(const file of files){
    if(file.startsWith('packages/')||file.includes('node_modules/react/')||file.includes('node_modules/react-dom/')||
       file.includes('react-reconciler/')||(file.startsWith('apps/')||file.startsWith('../example/react/'))&&!file.startsWith(base+'/')) throw Error('App boundary violation: '+file)
  }
  await writeFile(output+'/inputs.json',JSON.stringify(files,null,2))

}
