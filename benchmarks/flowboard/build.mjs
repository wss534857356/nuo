import { build } from 'esbuild'
import { mkdir, copyFile, cp, writeFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const dist = '../../runtime/dist/flowboard/web'
await mkdir('build/rnw/assets', {recursive:true})
await cp(dist,'build/paper',{recursive:true})
for (const f of ['app.js','assets/mark.png']) await copyFile(dist+'/'+f,'build/rnw/'+f)
const result = await build({
  absWorkingDir:process.cwd(),entryPoints:['rn.tsx'],outfile:'build/rnw/host.js',jsx:'automatic',minify:true,format:'iife',
  target:'es2022',platform:'browser',bundle:true,legalComments:'inline',metafile:true,
  define:{'process.env.NODE_ENV':'"production"',__DEV__:'false'},
  alias:{react:resolve('node_modules/react'),'react-dom':resolve('node_modules/react-dom')},
})
const inputs = Object.keys(result.metafile.inputs)
if(!inputs.some(n=>n.includes('react-native-web/')) || !inputs.some(n=>n.includes('react-dom/'))) throw Error('missing RN Web dependencies')
if(inputs.some(n=>n.includes('development.js') || n.includes('runtime/apps/') || n.includes('example/react/'))) throw Error('unexpected build input')
await writeFile('build/rnw/index.html', `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>纸间 · 流程白板</title><link rel="icon" href="data:,">
<style>*{box-sizing:border-box}html,body,#app{width:100%;height:100%;margin:0}body{font:16px "Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif}#app{display:flex;flex-direction:column;overflow:hidden}</style>
</head><body><main id="app"></main><script src="host.js"></script><script src="app.js"></script></body></html>`)
const app = await readFile(dist+'/app.js')
console.log('Production builds ready. Shared app.js',app.length,createHash('sha256').update(app).digest('hex'))
