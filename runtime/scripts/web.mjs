import { copyFile, readFile, writeFile } from 'node:fs/promises'
const read = path => readFile(path,'utf8')
export async function emitWeb({app,path,assets,notices,webTemplate,standalone='dist/'+app+'/index.html'}) {
  const scriptNames=['host.js','app.js']
  for(const f of ['canvaskit.js','canvaskit.wasm']) await copyFile('node_modules/canvaskit-wasm/bin/'+f,path+'/'+f)
  await copyFile(webTemplate+'/style.css',path+'/style.css')
  const base=await read(webTemplate+'/index.html')
  const html = (styles,script)=>base.replace('<!-- styles -->',()=>styles).replace('<!-- scripts -->',()=>script)
  await writeFile(path+'/index.html',html('<link rel="stylesheet" href="style.css">',scriptNames.map(n=>'<script src="'+n+'"></script>').join('\n')))
  if (!standalone) return
  const parts=['<!--\n'+notices.replaceAll('--','- -')+'-->']
  const glue=(await read(path+'/canvaskit.js')).replace(/<\/script/gi,'<\\/script')
  parts.push('<script type="application/octet-stream" data-module="canvaskit.js">'+glue+'</script>')
  for(const [index,asset] of ['scene.wasm','canvaskit.wasm',...assets].entries()){
    const isModule=index<2
    const encoded=(await readFile(path+'/'+(isModule?'':'assets/')+asset)).toString('base64')
    parts.push('<script type="application/octet-stream" data-'+(isModule?'wasm':'asset')+'="'+asset+'">'+encoded+'</script>')
  }
  for(const f of scriptNames) parts.push('<script>'+(await read(path+'/'+f)).replace(/<\/script/gi,'<\\/script')+'</script>')
  await writeFile(standalone,html('<style>'+await read(path+'/style.css')+'</style>',parts.join('\n')))
}
