import { copyFile, readFile, writeFile } from 'node:fs/promises'
const read = path => readFile(path,'utf8')
export async function emitWeb({app,path,assets,notices,webTemplate,standalone='dist/'+app+'/index.html'}) {
  for(const f of ['canvaskit.js','canvaskit.wasm']) await copyFile('node_modules/canvaskit-wasm/bin/'+f,path+'/'+f)
  await copyFile(webTemplate+'/style.css',path+'/style.css')
  const base=await read(webTemplate+'/index.html')
  const html = (styles,script)=>base.replace('<!-- styles -->',()=>styles).replace('<!-- scripts -->',()=>script)
  const site=html('<link rel="stylesheet" href="style.css">','<script data-nuo-entry src="host.js"></script>')
  await writeFile(path+'/index.html',site)
  await writeFile(path+'/worker.html',site.replace('data-nuo-entry ','data-nuo-entry="worker" '))
  if (!standalone) return
  const parts=['<!--\n'+notices.replaceAll('--','- -')+'-->']
  const glue=(await read(path+'/canvaskit.js')).replace(/<\/script/gi,'<\\/script')
  parts.push('<script type="application/octet-stream" data-module="canvaskit.js">'+glue+'</script>')
  for(const [index,asset] of ['scene.wasm','canvaskit.wasm',...assets].entries()){
    const isModule=index<2
    const encoded=(await readFile(path+'/'+(isModule?'':'assets/')+asset)).toString('base64')
    parts.push('<script type="application/octet-stream" data-'+(isModule?'wasm':'asset')+'="'+asset+'">'+encoded+'</script>')
  }
  const script=async name=>(await read(path+'/'+name)).replace(/<\/script/gi,'<\\/script')
  parts.push('<script type="application/octet-stream" data-module="app.js">'+await script('app.js')+'</script>')
  parts.push('<script data-nuo-entry>'+await script('host.js')+'</script>')
  const offline=html('<style>'+await read(path+'/style.css')+'</style>',parts.join('\n'))
  await writeFile(standalone,offline)
  if(standalone==='dist/'+app+'/index.html')
    await writeFile('dist/'+app+'/worker.html',offline.replace('<script data-nuo-entry>','<script data-nuo-entry="worker">'))
}
