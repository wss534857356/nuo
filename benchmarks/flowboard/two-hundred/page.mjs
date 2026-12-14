import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {fixture,dir,sha} from './fixture.mjs'
import {business} from './workload.mjs'
import assert from 'node:assert/strict'

process.chdir(dir)
await mkdir('build',{recursive:true})
const readJson=async file=>JSON.parse(await readFile(file,'utf8'))
// Use the exact same bundles after a run, even if dist is being rebuilt.
const data=process.argv.includes('--from-run')?await readJson('build/input.json'):await fixture()
const results=await readJson('summary.json')
const raw=await readJson('results.json')
if(process.argv.includes('--from-run'))assert.deepEqual(raw.hashes,data.hashes)
else if(raw.hashes.host!==data.hashes.host)console.warn('Reference timings use an earlier Web host.')
const timing=await readJson('compute.json')
if(process.argv.includes('--from-run')){
  assert.equal(timing.code,sha(business.toString()))
  assert.equal(timing.host,data.hashes.host)
}
const payload={...data,results:results.viewport,all:results.all,
  calculate:business.toString(),timing:timing.runs.map(r=>({split:r.split,ms:r.selectionMs,
    work:r.events.find(e=>e.status.endsWith('/1')).count}))}
const source=await readFile('playground.html','utf8')
assert.ok(source.includes('__CARD_PAYLOAD__'))
const html=source.replace('__CARD_PAYLOAD__',()=>JSON.stringify(payload).replaceAll('<','\\u003c'))
await writeFile('build/index.html',html)
console.log(new URL('./build/index.html',import.meta.url).href)
