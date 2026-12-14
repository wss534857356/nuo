// Verify the measurements in full before creating a timestamped snapshot.
import {fileURLToPath} from 'node:url'
import {readFile,writeFile,cp,mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
process.chdir(fileURLToPath(new URL('..',import.meta.url)))
const get=async path=>JSON.parse(await readFile(path,'utf8'))
const where='build/scale-results/'
const dest=process.argv[2]||'results/'+new Date().toISOString().slice(0,10)+'-scale'
const {env,byTarget,raw}=await get(where+'main/raw.json')
const {summary}=await get(where+'main/summary.json')
const breakdown=await get(where+'phases/breakdown.json')
const diff=await get(where+'diff/summary.json')
assert.equal(diff.summary.length,6)
assert.ok(diff.env.completed&&diff.summary.every(row=>row.runs===4))
assert.ok(env.completed && breakdown.env.completed && env.rounds>=3)
assert.equal(env.groups.length,8)
assert.equal(summary.length,118)
assert.equal(raw.length,110*env.rounds+8)
const names=['paper','skia','react','rnw','ck','sw','ckPaint','swPaint']
const heap=[]
for(const key of [...names,'paper-10k','skia-10k']){
  const data=byTarget[key]
  assert.ok(data.pixelChecks>0 && data.requests.length===env.rounds,key)
  assert.equal(data.activeEngine.isolated,false)
  if(key.startsWith('sw'))assert.ok(data.activeEngine.skwasm&&!data.activeEngine.canvasKit)
  if(key.startsWith('ck'))assert.ok(!data.activeEngine.skwasm&&data.activeEngine.canvasKit)
}
for(const target of names){
  const memory=raw.find(r=>r.name==='memory' && r.target===target)
  assert.ok(memory.steps===100&&memory.samples.length===200)
  const before=memory.startMem,after=memory.endMem
  const delta=Object.fromEntries(Object.entries(after).map(([key,value])=>[key,value-before[key]]))
  heap.push({target,before,after,delta})
  for(const n of [100,500,1000]){
    const r=summary.find(r=>r.target===target&&r.name==='drag'&&r.n===n)
    assert.equal(r.visibleSteps,env.rounds*64)
  }
}
for(const row of raw){
  assert.ok(row.perStepMs>0&&Number.isFinite(row.elapsed))
  assert.ok(row.samples.every(s=>s.interval>0 && Number.isFinite(s.ack)))
  assert.equal(row.samples.filter(s=>!s.empty).length,row.steps)
}
for(const r of summary)assert.equal(r.runs,r.name==='memory'?1:env.rounds)
assert.equal(breakdown.result.length,6)
const cards=await get('cards/summary.json')
const culled=await get('cards/culled-summary.json')
for (const r of [...cards.rows,...culled.rows])assert.ok(r.tree.visible===15&&r.observed===30&&r.received===30)
const lazy=await get('lazy/results/results.json')
assert.ok(lazy.summary.lazy.medianBodyBytes<lazy.summary.eager.medianBodyBytes)
const core=await get('core/results.json')
const hits=core.hits.map(h=>({n:h.n,chunks:h.chunks,wasmDirect:h.wasm.direct.median,
  wasmBatch:h.wasm.batch.median,dllDirect:h.dll.direct.median,dllBatch:h.dll.batch.median}))
const metrics={env,summary,heap,diff:diff.summary,breakdown:breakdown.result,cards:cards.rows,culled:culled.rows,
  lazy:lazy.summary,hits,targets:byTarget,checks:Object.values(byTarget).reduce((n,t)=>n+t.pixelChecks,0)}
await mkdir(dest,{recursive:true})
for(const file of ['main/raw.json','main/summary.json','phases/raw.json','phases/breakdown.json','main/screens',
  'diff/raw.json','diff/summary.json','diff/screens'])
  await cp(where+file,dest+'/'+file,{recursive:true})
await writeFile(dest+'/metrics.json',JSON.stringify(metrics,null,2)+'\n')
const csv=Object.keys(summary[0]).filter(field=>field!=='tasks')
await writeFile(dest+'/matrix.csv',[csv,...summary.map(s=>csv.map(field=>s[field]))].map(r=>r.join(',')).join('\r\n')+'\r\n')
console.log('Verified',raw.length,'runs /',summary.length,'rows /',metrics.checks,'pixels at',dest)
