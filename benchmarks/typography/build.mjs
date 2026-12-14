import { build } from 'esbuild'
import { readFile,writeFile,mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
await mkdir('build',{recursive:true})
const release='../../runtime/dist/typography/'
const pkg=JSON.parse(await readFile('node_modules/@chenglou/pretext/package.json','utf8'))
assert.equal(pkg.version,'1.0.0','Update the numeric port and ABI tests before upgrading Pretext')
const opts={absWorkingDir:process.cwd(),target:'es2022',platform:'browser',format:'iife',minify:true,bundle:true,legalComments:'inline'}
const out=await build({...opts,entryPoints:['suite.js'],outfile:'build/suite.js',metafile:true})
const files=Object.keys(out.metafile.inputs)
assert.ok(files.some(f=>f.endsWith('pretext/dist/line-break.js')))
assert.ok(files.some(f=>f.endsWith('runtime/packages/renderer/paragraph.ts')))
const manifest={pretext:pkg.version,files:{}}
for(const [name,file] of Object.entries({
  suite:'build/suite.js',scene:release+'web/scene.wasm',native:release+'windows/scene.dll',
  port:'build/port/pretext.wasm',dll:'build/port/pretext.dll',source:'port/pretext.cpp'
})){
  const data=await readFile(file)
  manifest.files[name]={bytes:data.length,gzip:gzipSync(data).length,sha256:createHash('sha256').update(data).digest('hex')}
}
await writeFile('build/manifest.json',JSON.stringify(manifest,null,2)+'\n')
console.log('Paper text benchmark built',manifest.pretext,manifest.files.suite.bytes,'bytes')
