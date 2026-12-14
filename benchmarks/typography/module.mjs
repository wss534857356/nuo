import {build} from 'esbuild'
import {readFile,mkdir,copyFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const binary=await readFile('build/port/pretext.wasm')
const license=await readFile('port/LICENSE.pretext','utf8')
await mkdir('artifacts',{recursive:true})
await build({
  absWorkingDir:process.cwd(),entryPoints:['port/browser.js'],target:'es2022',
  platform:'browser',format:'esm',bundle:true,minify:true,legalComments:'inline',
  banner:{js:'/*!\n'+license.replaceAll('*/','* /')+'\n*/'},
  outfile:'artifacts/pretext.mjs',define:{__PRETEXT_WASM__:JSON.stringify(binary.toString('base64'))}
})
for(const name of ['pretext.wasm','pretext.dll'])
  await copyFile('build/port/'+name,'artifacts/'+name)
const module=await readFile('artifacts/pretext.mjs')
console.log('Standalone ES module',module.length,'bytes, gzip',gzipSync(module).length)
