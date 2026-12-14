import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import os from 'node:os'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { layoutPacket } from '../../../runtime/packages/protocol/layout.ts'
import { encodeReplace } from '../../../runtime/packages/protocol/codec.ts'
import { layoutPacket as largeLayout } from './build/extended/layout.ts'
import { encodeReplace as largeReplace } from './build/extended/codec.ts'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const koffi = createRequire(new URL('../../../runtime/package.json',import.meta.url))('koffi')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const product = '../../../runtime/build/unified', control = 'build/control', extended = 'build/extended'
const rounds = 7, counts = [1,10,100,1000,10000,100000]
const results = {
  environment: {utc:new Date().toISOString(), node:process.version, arch:process.arch, os:os.type(),
    release:os.release(), cpu:os.cpus()[0].model, koffi:koffi.version, rounds, units:'ms per logical workload'},
  artifacts: {}, packets: [], calls: [], depth: [], hits: [], capacity: []
}
function load(dir, kind) {
  const path = new URL(dir + '/scene.' + (kind==='wasm'?'wasm':'dll'),import.meta.url)
  const file = readFileSync(path)
  const artifact = {bytes:file.length,sha256:sha(file)}
  results.artifacts[dir+'/'+kind]=artifact
  if(kind==='wasm') {
    const api = new WebAssembly.Instance(new WebAssembly.Module(file)).exports
    artifact.memory=api.memory.buffer.byteLength
    return {...api, bytes:(p,n)=>new Uint8Array(api.memory.buffer,p,n)}
  }
  const dll=koffi.load(fileURLToPath(path))
  const c=(name,n,ret='int')=>dll.func(name,ret,Array(n).fill('uint32_t'))
  const v={
    pui_input:c('pui_input',0,'void*'), pui_output:c('pui_output',0,'void*'), pui_layout:c('pui_layout',1),
    rsc_create:c('rsc_create',2,'uint32_t'),rsc_destroy:c('rsc_destroy',1,'void'),
    rsc_input:c('rsc_input',1,'void*'),rsc_stage:c('rsc_stage',3),rsc_activate:c('rsc_activate',2),
    rsc_hit:dll.func('uint32_t rsc_hit(uint32_t,uint32_t,float,float)'),
    bytes:(p,n)=>new Uint8Array(koffi.view(p,n)),
  }
  if(dir!==product) Object.assign(v,{probe_layout:c('probe_layout',2),probe_commit:c('probe_commit',4),
    probe_hits:c('probe_hits',4),probe_points:c('probe_points',0,'void*'),probe_ids:c('probe_ids',0,'void*')})
  return v
}

let sink=0
function measure(loop) {
  const elapsed=k=>{const t=performance.now(); sink ^= loop(k); return performance.now()-t}
  elapsed(1)
  let k=1, ms=elapsed(k)
  while(ms<.35 && k<65536) {k*=4; ms=elapsed(k)}
  k=Math.max(1,Math.min(65536,Math.ceil(k*1.8/Math.max(.01,ms))))
  elapsed(k)
  const values=Array.from({length:rounds},()=>elapsed(k)/k)
  const sorted=[...values].sort((a,b)=>a-b)
  return {median:sorted[3],min:sorted[0],max:sorted[6],iterations:k,samples:values}
}
const repeat = fn => measure(k=>{let x=0;for(let i=0;i<k;i++) x^=fn();return x})
function ok(code) {if(code)throw Error('core failure '+code);return code}
function packet(n, depth=2, wide=false) {
  // One chain of containers, all remaining leaves under its last container.
  const nodes=Array.from({length:n},(_,i)=>({
    id:i+1, parent:i===0?-1:Math.min(i-1,depth-2),
    container:i<depth-1?1:0, padding:[0,0,0,0], gap:0,
    align:3,justify:0, intrinsicWidth:1,intrinsicHeight:1,flex:1
  }))
  const scene={viewBox:[0,0,n,1],rects:nodes.map((_,i)=>({id:i+1,x:i,y:0,width:1,height:1,fill:'#a4dac4'}))}
  const layout=()=> (wide?largeLayout:layoutPacket)(nodes, Math.max(1,n-depth+1),1)
  const replace=()=> (wide?largeReplace:encodeReplace)({session:1,view:1,revision:1},scene)
  return {layout,replace,p:layout(),r:replace(),n,depth}
}
function bind(api,data,view=1) {
  const {p,r,n}=data
  const slot=api.rsc_create(1,view)
  assert.ok(slot)
  const input=api.bytes(api.pui_input(),p.length), output=api.bytes(api.pui_output(),n*16)
  const result=new Uint8Array(n*16)
  const source=r.slice(), h=new DataView(source.buffer)
  h.setUint32(16,view,true)
  const dst=api.bytes(api.rsc_input(slot),r.length)
  const dh=new DataView(dst.buffer,dst.byteOffset,dst.length)
  let rev=0
  function doLayout() {return ok(api.pui_layout(p.length))}
  function copyLayout(){input.set(p);result.set(output);return result[result.length-2]}
  function layout(){input.set(p);doLayout();result.set(output);return result[result.length-2]}
  function copyScene(){dst.set(source);return dst[dst.length-8]}
  function commit(){
    dh.setUint32(20,++rev,true)
    ok(api.rsc_stage(slot,r.length,1))
    return ok(api.rsc_activate(slot,rev))
  }
  function replace(){dst.set(source);return commit()}
  function probeCommit(k){
    ok(api.probe_commit(slot,r.length,rev,k));rev+=k;return rev
  }
  function validate(){
    assert.equal(api.rsc_hit(slot,rev,0,.5),1)
    assert.equal(api.rsc_hit(slot,rev,n-.5,.5),n)
    assert.equal(api.rsc_hit(slot,rev,n,.5),0)
  }
  layout();replace();validate()
  return {slot,input,output,result,rev:()=>rev,validate,layout,replace,doLayout,copyLayout,copyScene,
    commit,probeCommit,close:()=>api.rsc_destroy(slot)}
}
const digests = new Map()
function parity(key,bytes){
  const hash=sha(bytes)
  if(digests.has(key))assert.equal(hash,digests.get(key),key)
  digests.set(key,hash)
  return hash
}

const systems = ['wasm','dll'].map(kind=>({kind,prod:load(product,kind),loop:load(control,kind),big:load(extended,kind)}))
for(const n of [1,10,100,1000,4096,10000]) {
  const wide=n===10000, data=packet(n,2,wide)
  const entry={n,wide,layoutBytes:data.p.length,sceneBytes:data.r.length,
    layoutEncode:repeat(()=>data.layout().length),sceneEncode:repeat(()=>data.replace().length)}
  for(const {kind,prod,loop,big} of systems) {
    const core=wide?big:prod, helper=wide?big:loop
    const live=bind(core,data), inner=wide?live:bind(helper,data)
    try {
      entry.layoutHash=parity('row'+n,live.output)
      parity('row'+n,inner.output)
      entry[kind]={
        layoutCopy:repeat(live.copyLayout),layoutResident:repeat(live.doLayout),
        layoutCore:measure(k=>ok(helper.probe_layout(data.p.length,k))),layoutBatch:repeat(live.layout),
        sceneCopy:repeat(live.copyScene),sceneResident:repeat(live.commit),
        sceneCore:measure(inner.probeCommit),sceneBatch:repeat(live.replace)
      }
      parity('row'+n,inner.output)
      live.validate();inner.validate()
    }finally{live.close();if(!wide)inner.close()}
  }
  results.packets.push(entry)
  console.log('checked packet',n)
}
for(const n of [100,1000,4000]) for(const depth of [2,10,50,100]) {
  const data=packet(n,depth)
  const entry={n,depth}
  for(const {kind,prod,loop} of systems) {
    const a=bind(prod,data), b=bind(loop,data)
    try{
      entry[kind]={resident:repeat(a.doLayout),core:measure(k=>ok(loop.probe_layout(data.p.length,k))),total:repeat(a.layout)}
      entry.hash=parity(n+'/'+depth,a.output)
      parity(n+'/'+depth,b.output)
      const pos=new DataView(a.result.buffer)
      assert.equal(pos.getFloat32((n-1)*16,true),n-depth)
      assert.equal(pos.getFloat32((n-1)*16+8,true),1)
    }finally{a.close();b.close()}
  }
  results.depth.push(entry)
}
console.log('checked depth')

// Same 64-card scene and the exact same sequence of sample coordinates.
// Each point returns one ID, including the cost of writing or copying back IDs.
for (const n of counts) {
  const points=new Float32Array(n*2)
  const expected=Uint32Array.from({length:n},(_,i)=>(i*17+31)%64+1)
  for(let i=0;i<n;i++){points[2*i]=expected[i]-.5;points[2*i+1]=.5}
  const entry={n,chunks:Math.ceil(n/4096),hash:sha(expected)}
  for(const {kind,prod,loop} of systems) {
    const data=packet(64)
    const a=bind(prod,data), b=bind(loop,data)
    const queries=loop.bytes(loop.probe_points(),4096*8), ids=loop.bytes(loop.probe_ids(),4096*4)
    const result=new Uint32Array(n), bytes=new Uint8Array(result.buffer), input=new Uint8Array(points.buffer)
    const chunks=[]
    for(let i=0;i<n;i+=4096) {
      const k=Math.min(4096,n-i)
      chunks.push({p:input.subarray(i*8,(i+k)*8),out:ids.subarray(0,k*4),dest:i*4,k})
    }
    const direct=()=>{
      for(let i=0;i<n;i++)result[i]=prod.rsc_hit(a.slot,1,points[i*2],points[i*2+1])
      return result[n-1]
    }
    const batch=()=>{
      for(const c of chunks){
        queries.set(c.p)
        ok(loop.probe_hits(b.slot,1,c.k,1))
        bytes.set(c.out,c.dest)
      }
      return result[n-1]
    }
    try{
      direct();assert.deepEqual(result,expected)
      result.fill(0);batch();assert.deepEqual(result,expected)
      entry[kind]={direct:repeat(direct),batch:repeat(batch)}
      assert.deepEqual(result,expected)
      if (n<=4096) entry[kind].core=measure(k=>ok(loop.probe_hits(b.slot,1,n,k)))
    }finally{a.close();b.close()}
  }
  results.hits.push(entry)
}
console.log('checked hits')

for(const n of counts){
  const pieces=Array.from({length:Math.ceil(n/4096)},(_,i)=>Math.min(4096,n-4096*i))
  const sizes=[...new Set([1,...pieces])]
  const inputs=sizes.map(size=>packet(size))
  const entry={n,pieces}
  for(const {kind,prod,big} of systems) {
    const bound=inputs.map((data,i)=>bind(prod,data,i+1))
    const workload=pieces.map(k=>bound[sizes.indexOf(k)])
    function singles(fn){return repeat(()=>{let r=0;for(let i=0;i<n;i++)r^=fn();return r})}
    function batched(name){return repeat(()=>{let r=0;for(const p of workload)r^=p[name]();return r})}
    try{
      entry[kind]={
        layoutSingles:singles(bound[0].layout),layoutBatch:batched('layout'),
        sceneSingles:singles(bound[0].replace),sceneBatch:batched('replace')
      }
      for(const p of bound)p.validate()
      if(n===10000){
        const one=bind(big,packet(n,2,true))
        try{
          entry[kind].wideLayout=repeat(one.layout)
          entry[kind].wideScene=repeat(one.replace)
          one.validate()
        }finally{one.close()}
      }
    }finally{for(const p of bound)p.close()}
  }
  results.calls.push(entry)
  console.log('checked ABI workloads',n)
}
for(const size of [64,1000,4096,10000]){
  const entry={size,wide:size>4096}
  for(const {kind,prod,big} of systems){
    const core=entry.wide?big:prod, b=bind(core,packet(size,2,entry.wide))
    try {
      const hit=x=>()=>core.rsc_hit(b.slot,1,x,.5)
      entry[kind]={front:repeat(hit(size-.5)), back:repeat(hit(.5))}
      b.validate()
    }finally{b.close()}
  }
  results.capacity.push(entry)
}
results.sink=sink
results.finished=new Date().toISOString()
writeFileSync('results.json',JSON.stringify(results,null,2)+'\n')
console.log('validated and saved',digests.size,'unique layout hashes')
