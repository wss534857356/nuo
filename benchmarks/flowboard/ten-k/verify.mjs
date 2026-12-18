// The runner checks every browser before checkpointing. Running this file
// directly rechecks the saved evidence and recomputes all summary fields.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {parseArgs} from 'node:util'

export const modes=['rustgpu','pixigl','wgpu','pixigpu']
export const sizes=[1000,5000,10000],steps=12,batches=3
export const backends={rustgpu:'Rust WebGL2',pixigl:'PixiJS WebGL2',wgpu:'BrowserWebGpu',pixigpu:'PixiJS WebGPU'}
const order=[[0,1,3,2],[1,2,0,3],[2,3,1,0],[3,0,2,1]]
const views=['near','all'],operations=['down','drag','drop','pan','zoom','batch','undo']
const median=xs=>{
  const a=xs.toSorted((a,b)=>a-b)
  return (a[(a.length-1)>>1]+a[a.length>>1])/2
}
const round=x=>+x.toFixed(3)

export function schedule(counts,smoke){
  return order.slice(0,smoke?1:4).flatMap((row,i)=>
    counts.flatMap(count=>row.map(key=>({round:i+1,count,mode:modes[key]}))))
}

function checkView(v,count,all){
  const {warm,end,states:s}=v
  assert.equal(warm.pid,end.pid)
  assert.ok(warm.pid>0&&warm.privateMiB>0&&end.privateMiB>0)
  assert.ok(end.cpuMs>=warm.cpuMs&&v.dragCpu>=0&&v.panCpu>=0)
  assert.equal(s.changes.length,batches)
  assert.equal(s.restores.length,batches)
  const origin=s.start
  assert.ok(typeof origin.hash==='string'&&origin.hash.length>0)
  assert.equal(origin.edges,3)
  assert.ok(all?origin.visible===count:origin.visible>0&&origin.visible<count)
  for(const state of [origin,s.drag,s.restored,s.pan,s.peak,s.zoom,...s.changes,...s.restores]){
    assert.equal(state.edges,origin.edges)
    assert.ok(typeof state.hash==='string'&&state.hash.length>0)
    assert.ok(Number.isInteger(state.visible)&&state.visible>0&&state.visible<=count)
    assert.equal(state.center.length,2)
    assert.ok([state.x,state.y,state.scale,...state.center].every(Number.isFinite))
    assert.ok(state.scale>0)
  }
  assert.notEqual(s.drag.hash,origin.hash,'drag must move a card')
  assert.notDeepEqual(s.drag.center,origin.center)
  assert.deepEqual(s.restored,origin,'drag undo did not restore the original board')
  assert.ok(s.pan.x!==origin.x||s.pan.y!==origin.y,'camera failed to pan')
  assert.equal(s.pan.scale,origin.scale)
  assert.ok(s.peak.scale>origin.scale&&s.zoom.scale<s.peak.scale,'wheel must zoom both ways')
  for(const state of [s.pan,s.peak,s.zoom])assert.equal(state.hash,origin.hash,'camera changed the model')
  for(let i=0;i<batches;i++){
    assert.notEqual(s.changes[i].hash,origin.hash,'batch did not change the model')
    assert.deepEqual(s.changes[i].center,origin.center,'batch moved the center card')
    assert.deepEqual(s.restores[i],origin,'batch undo did not restore the original board')
  }
  const expected={down:0,drag:1,drop:1,pan:0,zoom:0,batch:count/10,undo:count/10}
  for(const op of operations){
    assert.equal(v[op].length,op==='batch'||op==='undo'?batches:op==='down'||op==='drop'?1:steps)
    for(const [ms,visible,changed,painted] of v[op]){
      assert.ok(Number.isFinite(ms)&&ms>=0,op+' missing timing')
      assert.ok(Number.isInteger(visible)&&visible>0&&visible<=count,op+' invalid visibility')
      assert.ok(Number.isInteger(painted)&&painted>0&&painted<=count,op+' invalid draw count')
      if(op!=='drag')assert.ok(painted>=visible)
      assert.equal(changed,expected[op],op+' changed count')
    }
  }
}

export function checkRun(row,job,previous){
  const {mode,count,round}=row
  assert.deepEqual({mode,count,round},job)
  assert.equal(row.backend,backends[mode],'Unexpected renderer or fallback')
  assert.equal(row.near.warm.pid,row.all.warm.pid,'Views must share the same page')
  assert.equal(row.near.states.start.hash,row.all.states.start.hash)
  const peer=previous.find(r=>r.count===count)
  for(const view of views){
    const data=row[view]
    checkView(data,count,view==='all')
    if(!peer)continue
    assert.deepEqual(data.states,peer[view].states,view+' camera, geometry or label mismatch')
    for(const op of operations){
      const counts=v=>v[op].map(sample=>sample.slice(1,3))
      assert.deepEqual(counts(data),counts(peer[view]),view+' '+op+' visibility or changes differ')
    }
  }
}

export function summarize({counts,runs}){
  const summary={}
  for(const count of counts){
    const group=summary[count]={near:{},all:{}}
    for(const view of views)for(const mode of modes){
      const rows=runs.filter(r=>r.count===count&&r.mode===mode).map(r=>r[view])
      const mid=f=>round(median(rows.map(f)))
      const stats=group[view][mode]={
        memory:mid(r=>r.warm.privateMiB),visible:rows[0].states.start.visible,
        dragCpu:mid(r=>r.dragCpu),panCpu:mid(r=>r.panCpu),
      }
      // Each browser contributes one median. The P95 pools all individual
      // submissions, including the 3 batch commits per browser.
      for(const op of operations){
        const times=r=>r[op].map(sample=>sample[0])
        const pooled=rows.flatMap(times).sort((a,b)=>a-b)
        stats[op]=mid(r=>median(times(r)))
        stats[op+'P95']=round(pooled[Math.ceil(pooled.length*.95)-1])
      }
    }
  }
  return summary
}

if(import.meta.main){
  const {values:args}=parseArgs({options:{smoke:{type:'boolean'},count:{type:'string'}}})
  const smoke=!!args.smoke||args.count!==undefined
  const file=smoke?'build/smoke.json':'results.json'
  const data=JSON.parse(await readFile(new URL(file,import.meta.url),'utf8'))
  assert.equal(data.status,'passed')
  assert.equal(data.smoke,smoke)
  assert.deepEqual(data.modes,modes)
  assert.deepEqual(data.sampleFields,['ms','visible','changed','painted'])
  assert.deepEqual([data.steps,data.batches],[steps,batches])
  if(!smoke||data.counts.length!==1)assert.deepEqual(data.counts,sizes)
  else assert.ok(sizes.includes(data.counts[0]))
  if(args.count!==undefined)assert.deepEqual(data.counts,[Number(args.count)])
  assert.ok(data.inputs&&Object.keys(data.inputs).length)
  for(const page of ['rustgpu','wgpu','pixi'])assert.match(data.sources['/'+page+'.html'],/^[a-f0-9]{64}$/)
  const jobs=schedule(data.counts,smoke)
  assert.equal(data.runs.length,jobs.length)
  data.runs.forEach((row,i)=>checkRun(row,jobs[i],data.runs.slice(0,i)))
  assert.deepEqual(data.summary,summarize(data))
  console.log(file,'verified:',jobs.length,'browsers,',jobs.length*2,'views,',
    jobs.length*2*steps*3,'gesture steps,',jobs.length*2*batches,'batches and undos')
}
