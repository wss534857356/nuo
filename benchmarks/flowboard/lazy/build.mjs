import {existsSync} from 'node:fs'
import {readFile,writeFile,mkdir,copyFile,cp,readdir} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {emitWeb} from '../../../runtime/scripts/web.mjs'

const dir=fileURLToPath(new URL('.',import.meta.url))
const runtime=fileURLToPath(new URL('../../../runtime/',import.meta.url))
const build=join(dir,'../build')
const base=join(build,'lazy-baseline-20261214/web')
const fixture=join(dir,'fixtures')
const hash=data=>createHash('sha256').update(data).digest('hex')
process.chdir(runtime)
const {build:bundle}=createRequire(join(runtime,'package.json'))('esbuild')
const {files}=JSON.parse(await readFile(join(fixture,'baseline.json')))
for(const [file,meta] of Object.entries(files)){
  const to=join(base,file)
  if(!existsSync(to)){
    const source=file.startsWith('canvaskit.') ? await readFile('node_modules/canvaskit-wasm/bin/'+file)
      : gunzipSync(await readFile(join(fixture,file+'.gz')))
    await mkdir(dirname(to),{recursive:true})
    await writeFile(to,source,{flag:'wx'})
  }
  assert.equal(hash(await readFile(to)),meta.sha256,'baseline changed: '+file)
}
if(process.argv.includes('--frozen')) {
  // Restore exactly the two measured HTTP inputs, even after later edits.
  const out=join(build,'lazy-replay/web')
  const measured=JSON.parse(await readFile(join(dir,'results/results.json')))
  for(const [name,info] of Object.entries(measured.files.lazy)){
    const contents=['index.html','host.js'].includes(name)?
      gunzipSync(await readFile(join(fixture,'lazy-'+name+'.gz'))):await readFile(join(base,name))
    assert.equal(hash(contents),info.sha256,name)
    await mkdir(dirname(join(out,name)),{recursive:true})
    await writeFile(join(out,name),contents)
  }
  console.log('Restored measured HTTP builds and checked SHA-256.')
  process.exit(0)
}
const webTemplate='packages/platform-web'
const result=await bundle({
  absWorkingDir:runtime,
  entryPoints:[webTemplate+'/main.ts'],bundle:true,format:'iife',platform:'browser',
  target:'es2022',minify:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
  legalComments:'inline',metafile:true,write:false,
})
assert.ok(Object.keys(result.metafile.inputs).every(key=>!key.startsWith('apps/')&&!key.includes('example/react/')))
const host=result.outputFiles[0].contents
for(const app of process.argv.includes('--scenes')?['flowboard','whiteboard','pomodoro']:['flowboard']){
  const src=app==='flowboard'?base:'dist/'+app+'/web'
  const path=join(build,'lazy-candidate',app,'web')
  await mkdir(path,{recursive:true})
  for(const name of ['app.js','app.json','scene.wasm','THIRD-PARTY-NOTICES.txt'])await copyFile(join(src,name),join(path,name))
  await cp(join(src,'assets'),join(path,'assets'),{recursive:true})
  const assets=await readdir(join(path,'assets'))
  const notices=await readFile(join(path,'THIRD-PARTY-NOTICES.txt'),'utf8')
  await writeFile(join(path,'host.js'),host)
  await emitWeb({app,path,assets,notices,webTemplate,standalone:join(path,'../index.html')})
  if(app==='flowboard')for(const [file,meta] of Object.entries(files)){
    if(file!=='host.js'&&file!=='index.html')assert.equal(hash(await readFile(join(path,file))),meta.sha256,file)
  }
  console.log(app,'lazy host SHA256',hash(host))
}
