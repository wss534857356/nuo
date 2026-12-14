import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const { PNG } = createRequire(import.meta.url)('../node_modules/playwright-core/lib/utilsBundle.js')
const culled=process.argv.includes('--culled')
const prefix=culled?'culled-':''
const { raw, summary, env, manifest } = JSON.parse(readFileSync(prefix+'results.json'))
const quantile=(values,q)=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*q)-1]
const median=values=>quantile(values,.5)

// rAF cadence alone includes unchanged frames. Also count when the measured
// center actually reached each requested position.
function movement(r){
  const times = r.inputs.map(e=>r.frames.find(f=>f.time>=e.time&&
    Math.abs(f.dx-e.dx)<.5&&Math.abs(f.dy-e.dy)<.5)?.time).filter(Number.isFinite)
  assert.equal(times.length,r.metrics.observed)
  const delta=times.slice(1).map((t,i)=>t-times[i])
  return {
    observed:times.length, inputHz:(r.inputs.length-1)*1000/r.metrics.elapsedMs,
    updatesHz:(times.length-1)*1000/(times.at(-1)-times[0]),
    updateIntervalP95:quantile(delta,.95),
  }
}

const rows=summary.map(({target,size,tree,stats})=>{
  const runs=raw.filter(r=>r.target===target&&r.size===size)
  assert.equal(runs.length,env.rounds)
  for(const r of runs){
    assert.deepEqual(r.tree,tree)
    assert.equal(r.final[0],660)
    assert.equal(r.final[1],376)
    assert.equal(r.inputs.length,env.steps)
    assert.ok(r.inputs.every(e=>e.trusted))
  }
  const timing=runs.map(movement)
  return {size,target,tree,
    ...Object.fromEntries(Object.entries(stats).map(([k,v])=>[k,v.median])),
    taskRange:[stats.taskMs.min,stats.taskMs.max],
    inputHz:median(timing.map(t=>t.inputHz)),updatesHz:median(timing.map(t=>t.updatesHz)),
    updateIntervalP95:median(timing.map(t=>t.updateIntervalP95)),
  }
})
const visuals=[]
for(const size of new Set(rows.map(r=>r.size))){
  const sample=raw.filter(r=>r.size===size)
  for(const r of sample) {
    assert.equal(r.geometry,sample[0].geometry)
    assert.deepEqual(r.beforeEdges,sample[0].beforeEdges)
    assert.deepEqual(r.movedEdges,sample[0].movedEdges)
  }
  const screenshot=(name,prefix)=>PNG.sync.read(readFileSync('build/'+prefix+name+'-'+size+'.png'))
  const [a,b]=['paper','rnw'].map(name=>screenshot(name,prefix))
  assert.equal(a.width,b.width)
  assert.equal(a.height,b.height)
  let changed=0, boardChanged=0, diff=0
  for(let i=0;i<a.data.length;i+=4){
    let pixel=0
    for(let k=i;k<i+3;k++) pixel+=Math.abs(a.data[k]-b.data[k])
    diff+=pixel
    if(pixel){changed++;if(i>=a.width*74*4)boardChanged++}
  }
  const vsFull={}
  if(culled)for(const name of ['paper','rnw']) {
    const base=screenshot(name,'')
    const current=name==='paper'?a:b
    let different=0
    for(let j=4*a.width*74;j<a.data.length;j+=4) {
      if(base.data.readUInt32LE(j)!==current.data.readUInt32LE(j))different++
    }
    vsFull[name]=different
    assert.equal(different,0,'Culling must preserve the visible board')
  }
  visuals.push({size,pixels:a.width*a.height,changed,boardChanged,meanChannelDiff:diff/(3*a.width*a.height),vsFull})
}
console.table(rows.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,typeof v==='number'?+v.toFixed(2):v]))))
console.table(visuals)
writeFileSync(prefix+'summary.json',JSON.stringify({env,manifest,rows,visuals},null,2)+'\n')
