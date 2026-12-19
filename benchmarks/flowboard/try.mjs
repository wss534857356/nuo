// Standalone manual playground. Only the size lookup and offline asset URLs
// differ from the interactive benchmarks. It never starts a timed test.
import {readFile, writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {strict as assert} from 'node:assert'
import {createHash} from 'node:crypto'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const text = file=>readFile(file,'utf8')
const b64 = async file=>(await readFile(file)).toString('base64')
const manifest = JSON.parse(await text('cards/build/culled-manifest.json'))
const mark = await b64('build/paper/assets/mark.png')
// Keep the old measured bundles intact. Rebuild the new capacity-adjusted
// demo in separate output folders. The five-card mode uses the stock build.
for(const args of [['core/build.mjs'],['cards/build.mjs'],['cards/build.mjs','--culled']])
  execFileSync(process.execPath,[...args,'--playground'],{stdio:'inherit',windowsHide:true})
const web='../../runtime/dist/flowboard/web/'
const latest={
  style:await text(web+'style.css'),mark:await b64(web+'assets/mark.png'),
  five:await text(web+'app.js'),host:await text(web+'host.js'),core:await b64(web+'scene.wasm'),
  paper:await text('cards/build/playground/host-wide.js'),
  wasm:await b64('core/build/playground/scene.wasm'),
  full:await text('cards/build/playground/app.js'),clipped:await text('cards/build/playground/culled-app.js')
}
for(const core of [latest.core,latest.wasm]){
  const mod=new WebAssembly.Module(Buffer.from(core,'base64'))
  assert.ok(WebAssembly.Module.exports(mod).some(e=>e.name==='pdg_move'))
}
// Render the current report labels without rewriting the archived report
// or any historical metrics, IDs and hashes.
const metrics=JSON.parse(await text('results/2026-12-14-scale/metrics.json'))
const report=(await text('scale/report.html')).replace('__BENCH_DATA__',()=>JSON.stringify(metrics).replaceAll('<','\\u003c'))
const bundle = {
  latest,
  report,
  paper:await text('cards/build/host-wide.js'),
  rnw:await text('build/rnw/host.js'),
  style:await text('build/paper/style.css'),
  wasm:await b64('core/build/extended/scene.wasm'),
  mark, five:await text('build/paper/app.js'),
  full:await text('cards/build/app.js'), clipped:await text('cards/build/culled-app.js')
}
const sha=data=>createHash('sha256').update(data).digest('hex')
for (const [key,hash] of Object.entries({paper:manifest.wideHost,rnw:manifest.rnwHost,full:manifest.baseline,clipped:manifest.app}))
  assert.equal(sha(bundle[key]),hash,key+' is not the measured version')
assert.equal(sha(Buffer.from(bundle.wasm,'base64')),manifest.wideWasm)
for(const source of [bundle,latest])for(const key of ['full','clipped']){
  const lookup='window.location.pathname'
  assert.equal(source[key].split(lookup).length,2)
  source[key]=source[key].replace(lookup,'"/1000/"')
}
const imagePath=/uri:"assets\/"\+\w+\.src/
assert.match(bundle.rnw,imagePath)
bundle.rnw=bundle.rnw.replace(imagePath,'uri:"data:image/png;base64,'+mark+'"')
const html=(await text('try-template.html')).replace('OFFLINE_DATA',()=>JSON.stringify(bundle).replaceAll('<','\\u003c'))
await writeFile('../../example/legacy-board/try.html',html)
