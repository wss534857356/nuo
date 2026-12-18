// Verify a completed --pixi run against its isolated builds, without launching
// another browser or mixing a smoke run into the four-round measurements.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const smoke=process.argv.includes('--smoke')
const file=smoke?'build/pixi-smoke.json':'pixi-results.json'
const results=JSON.parse(await readFile(file,'utf8'))
const {inputs,runs}=results
const modes=['rustgpu','pixigl','wgpu','pixigpu']
const backends=['Rust WebGL2','PixiJS WebGL2','BrowserWebGpu','PixiJS WebGPU']
const order=[[0,1,3,2],[1,2,0,3],[2,3,1,0],[3,0,2,1]]
const rounds=smoke?1:4,repeats=smoke?1:3,moves=24*repeats
const sha=data=>createHash('sha256').update(data).digest('hex')
const median=xs=>{
  const a=xs.toSorted((a,b)=>a-b)
  return (a[(a.length-1)>>1]+a[a.length>>1])/2
}
const round=n=>+n.toFixed(3)
const positive=n=>Number.isSafeInteger(n)&&n>0

assert.deepEqual(results.modes,modes)
assert.deepEqual(results.order,order)
assert.deepEqual(results.viewport,{width:1440,height:900})
assert.deepEqual([results.dpr,results.steps,results.repeats],[1,24,repeats])
const schedule=order.slice(0,rounds).flatMap((row,i)=>
  (i%2?[false,true]:[true,false]).flatMap(all=>row.map(key=>[i+1,all,modes[key]])))
assert.deepEqual(runs.map(r=>[r.index,r.all,r.mode]),schedule)
assert.equal(inputs.pixiVersion,'8.23.0')
const pixi=JSON.parse(await readFile('../node_modules/pixi.js/package.json','utf8'))
assert.equal(pixi.version,inputs.pixiVersion)
const painter=await readFile('build/pixi-painter.js','utf8')
assert.equal(sha(painter),inputs.pixijs)
for(const key of ['app','client','core','font','glyphs','pixijs','rustgpu','wgpu'])
  assert.match(inputs[key],/^[a-f0-9]{64}$/)
for(const name of ['rustgpu','wgpu','pixi']){
  const source=name==='pixi'?'pixi':'pixi-'+name
  const html=await readFile('build/'+source+'.html','utf8')
  assert.equal(html.includes(painter.trim().replace(/<\/script/gi,'<\\/script')),name==='pixi')
  const assets=JSON.parse(html.match(/<script[^>]*id="assets"[^>]*>([^<]+)<\/script>/)[1])
  assert.deepEqual(assets.inputs,inputs,name+' input mismatch')
  for(const key of ['core','font','glyphs'])
    assert.equal(sha(Buffer.from(assets[key],'base64')),inputs[key],name+' '+key)
  for(const key of ['sk','cpui','rustgpu','wgpu'])assert.ok(!assets[key],name+' inlines '+key)
  if(name!=='pixi')assert.equal(sha(await readFile('build/'+name+'.wasm')),inputs[name])
}

for(const all of [true,false]){
  const view=runs.filter(r=>r.all===all)
  const summary=results.summary[all?'all':'viewport']
  assert.equal(new Set(view.map(r=>r.geometry)).size,1,'different trajectories')
  assert.equal(new Set(view.map(r=>r.total)).size,1,'different visible node counts')
  for(const [i,mode] of modes.entries()){
    const rows=view.filter(r=>r.mode===mode)
    const pixi=mode.startsWith('pixi')
    const counters=pixi?['updated']:['draws','instances','uploadedBytes']
    for(const r of rows){
      assert.equal(r.backend,backends[i])
      assert.match(r.geometry,/^[a-f0-9]{64}$/)
      assert.ok(positive(r.total)&&r.total>=(all?1600:130))
      assert.equal(r.moveLayouts,0)
      assert.ok(positive(r.glyphs)&&positive(r.labels[0]))
      assert.deepEqual(r.labels,[r.labels[0],r.labels[0]])
      assert.equal(r.warm.pid,r.end.pid)
      assert.ok(positive(r.warm.pid)&&r.warm.privateMiB>0&&r.end.privateMiB>0)
      assert.equal(r.cpu,r.cpuEnd-r.cpuStart)
      assert.ok(r.warm.cpuMs<=r.cpuStart&&r.cpuEnd<=r.end.cpuMs)
      for(const metric of ['edit','down','up','cpu','wall','busy'])
        assert.ok(Number.isFinite(r[metric])&&r[metric]>0,mode+' '+metric)
      for(const key of ['elapsed','draw','painted',...counters]){
        assert.equal(r[key].length,moves)
        assert.ok(r[key].every(n=>Number.isFinite(n)&&n>=0))
      }
      for(const key of counters)assert.ok(r[key].every(positive))
      if(pixi){
        assert.ok(r.painted.every((n,i)=>n<r.total&&n>=r.updated[i]))
        assert.ok(r.updated.every(n=>n<r.total))
      }else{
        assert.ok(r.painted.every(n=>positive(n)&&n<r.total))
        assert.ok(r.draws.every(n=>n===1))
        assert.ok(r.uploadedBytes.every((n,j)=>n===r.instances[j]*64))
      }
    }
    const mid=f=>round(median(rows.map(f)))
    const sorted=rows.flatMap(r=>r.elapsed).sort((a,b)=>a-b)
    const expected={
      move:mid(r=>median(r.elapsed)),p95:round(sorted[Math.ceil(sorted.length*.95)-1]),
      down:mid(r=>r.down),up:mid(r=>r.up),edit:mid(r=>r.edit),
      memory:mid(r=>r.warm.privateMiB),cpu:mid(r=>r.cpu/repeats),
      mainTask:mid(r=>r.busy/repeats),wall:mid(r=>r.wall/repeats),
      drawn:mid(r=>median(r.painted)),total:rows[0].total,n:rounds*moves,
    }
    for(const key of counters)expected[key]=mid(r=>median(r[key]))
    for(const [key,value] of Object.entries(expected))
      assert.equal(summary[mode][key],value,mode+' '+key)
  }
  for(let index=1;index<=rounds;index++){
    const take=mode=>view.find(r=>r.index===index&&r.mode===mode)
    const gl=take('rustgpu'),gpu=take('wgpu')
    // The retained wgpu pass paints an extra opaque quad under its scissor.
    assert.deepEqual(gpu.instances,gl.instances.map(n=>n+1))
    assert.deepEqual(gpu.painted,gl.painted)
    assert.deepEqual(take('pixigl').updated,take('pixigpu').updated)
  }
}
console.log(file+' verified:',runs.length,'drags,',runs.length*moves,'moves,',runs.length,'title edits')
