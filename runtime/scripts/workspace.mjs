import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, readdir, writeFile, copyFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { writeNotices } from './notices.mjs'
import { compileApp } from './build.mjs'
import { emitWeb } from './web.mjs'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const args=process.argv.slice(2)
const targets = args.filter(a=>!a.startsWith('--')).map(name=>name.replace(/^apps[/\\]/,''))
const reuse=args.includes('--reuse-host')
const windows=process.platform==='win32' && !args.includes('--web')
const web=!args.includes('--windows')
if(!windows&&!web) throw Error('No supported platform requested')
const root='build/unified'
const webTemplate='packages/platform-web'
const invoke=(...args)=>execFileSync(process.execPath,args,{stdio:'inherit',windowsHide:true})
const hash = async path => createHash('sha256').update(await readFile(path)).digest('hex')
const es = {
  bundle:true,format:'iife',platform:'browser',target:'es2022',minify:!args.includes('--debug'),
  jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},legalComments:'inline',
  metafile:true,
}
const roots=['apps','../example/react']
const source=name=>roots.map(dir=>dir+'/'+name).find(dir=>existsSync(dir+'/App.tsx'))
const apps = targets.length ? targets : [...new Set((await Promise.all(roots.filter(dir=>existsSync(dir)).map(dir=>readdir(dir)))).flat())].filter(source)
for(const app of apps) {
  if(!/^[a-zA-Z0-9_-]+$/.test(app)||!source(app)) throw Error('Expected apps/<name>/App.tsx or ../example/react/<name>/App.tsx: '+app)
}
await mkdir(root,{recursive:true})

// Never reuse a pre-rename host with an app bundle targeting globalThis.Nuo.
const bundlePath=platform=>root+'/nuo-'+platform+'-host.js'
async function host(platform,entry){
  const outfile=bundlePath(platform)
  if(reuse && existsSync(outfile))return
  // ClearScript has no browser canvas. Inject lexical bindings only in the
  // Windows host bundle, never into user code or the browser's global scope.
  const inject=platform==='windows'?['packages/platform-windows/pretext-env.ts']:[]
  const result=await build({...es,entryPoints:[entry],outfile,inject})
  if(!Object.keys(result.metafile.inputs).some(f=>f.endsWith('@chenglou/pretext/dist/layout.js')))
    throw Error('Missing Pretext in '+platform+' host')
  if(Object.keys(result.metafile.inputs).some(name=>roots.some(dir=>name.startsWith(dir+'/')))) throw Error('Host imported app code')
  await writeFile(root+'/'+platform+'-host.meta.json',JSON.stringify(result.metafile,null,2))
}

if(!reuse||!existsSync(root+'/scene.wasm')||windows&&!existsSync(root+'/scene.dll')){
  invoke('packages/core/build.mjs',...(windows?[]:['--web']))
}
if(windows){
  await host('windows','packages/platform-windows/main.ts')
  if(!reuse||!existsSync(root+'/windows/NuoHost.exe')) invoke('packages/platform-windows/build.mjs')
}
if(web) await host('web',webTemplate+'/main.ts')
if(args.includes('--hosts-only')) process.exit(0)

async function compile(app){
  const base=source(app), output=root+'/apps/'+app
  await compileApp(app,base,output,es)
  const assetDir=base+'/assets'
  const assets=existsSync(assetDir)?(await readdir(assetDir,{recursive:true,withFileTypes:true})).filter(e=>e.isFile())
    .map(e=>e.parentPath.replaceAll('\\','/').slice(assetDir.length+1)+(e.parentPath.length>assetDir.length?'/':'')+e.name):[]
  for(const name of assets) if(!/^[\w./-]+$/.test(name)) throw Error('Use a simple asset path: '+name)
  const manifest={app,appJS:await hash(output+'/app.js'),assets:{}}
  for (const name of assets) manifest.assets[name]=await hash(assetDir+'/'+name)

  async function deploy(target) {
    const path='dist/'+app+'/'+target
    await mkdir(path,{recursive:true})
    if(target==='windows') {
      const cached = reuse && existsSync(path+'/NuoHost.exe') && existsSync(path+'/NuoHost.dll') &&
        await hash(root+'/windows/NuoHost.dll') === await hash(path+'/NuoHost.dll')
      if(!cached) await cp(root+'/windows',path,{recursive:true})
    }
    if(assets.length) await cp(assetDir,path+'/assets',{recursive:true})
    for (const name of ['app.js','app.json']) await copyFile(output+'/'+name,path+'/'+name)
    await copyFile(bundlePath(target),path+'/host.js')
    const binary=target==='web'?'scene.wasm':'scene.dll'
    await copyFile(root+'/'+binary,path+'/'+binary)
    const notices=await writeNotices(target,{name:'NuoHost',prefix:app+'/',source:'packages',windowsDir:'packages/platform-windows'})
    if(await hash(path+'/app.js')!==manifest.appJS) throw Error('Application bundle mismatch')
    manifest[target]={host:await hash(path+'/host.js'),core:await hash(path+'/'+binary)}
    if(target==='windows') {
      manifest[target].exe=await hash(path+'/NuoHost.exe')
      manifest[target].assembly=await hash(path+'/NuoHost.dll')
      return
    }
    await emitWeb({app,path,assets,notices,webTemplate})
  }
  if(windows) await deploy('windows')
  if(web) await deploy('web')
  await writeFile(output+'/manifest.json',JSON.stringify(manifest,null,2)+'\n')
  console.log(app,'app.js',manifest.appJS,'→ dist/'+app)
}
for(const app of apps) await compile(app)
