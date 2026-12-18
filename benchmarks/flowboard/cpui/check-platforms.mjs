// Run after check-windows.mjs and check-wgpu.mjs. Compare geometry and
// the real renderer output, allowing different system text antialiasing.
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {PNG}=createRequire(import.meta.url)('../../../runtime/node_modules/playwright-core/lib/utilsBundle.js')
const read=async name=>JSON.parse(await readFile('build/'+name+'/checks.json','utf8'))
const [web,windows]=await Promise.all([read('webgpu'),read('windows')])
const sha=data=>createHash('sha256').update(data).digest('hex')
const report={
  browser:web.browser,inputs:Object.fromEntries(['app','core','glyphs','font'].map(k=>[k,web.runs[0].inputs[k]])),
  windows:{backend:windows.runs[0].view.backend,adapter:windows.runs[0].view.adapter},
  web:{backend:web.runs[0].stats.first.backend,adapter:web.runs[0].gpu.adapter},
  wgsl:{},frames:[],maxCoordinateError:0,
}
for(const shader of ['batch','present']){
  report.wgsl[shader]=sha(await readFile('../../../runtime/nuo-renderer/src/'+shader+'.wgsl'))
}
for(const target of [web,windows]){
  assert.equal(target.runs.length,4)
  for(const prefix of ['all','near']){
    const full=target.runs.find(r=>r.name===prefix+'-full')
    const dirty=target.runs.find(r=>r.name===prefix+'-dirty')
    assert.deepEqual(full.hashes,dirty.hashes)
    assert.equal(Object.keys(full.hashes).length,prefix==='all'?7:9)
  }
}
for(const n of windows.runs){
  const w=web.runs.find(r=>r.name===n.name)
  assert.equal(n.view.backend,'Dx12')
  assert.equal(w.stats.first.backend,'BrowserWebGpu')
  for(const key of Object.keys(report.inputs)){
    assert.match(report.inputs[key],/^[a-f0-9]{64}$/)
    assert.equal(n.view.inputs[key],report.inputs[key])
    assert.equal(w.inputs[key],report.inputs[key])
  }
  assert.deepEqual(Object.keys(n.hashes),Object.keys(w.hashes))
  for(const key of Object.keys(n.hashes)){
    const a=n.stats[key],b=w.stats[key]
    for(const prop of ['cards','edges','changed','patch','layouts','moves'])assert.equal(a[prop],b[prop])
    for(const prop of ['instances','total','painted','draws'])assert.equal(a.paint[prop],b.paint[prop])
    const offset=Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y))
    assert.ok(offset<.05)
    report.maxCoordinateError=Math.max(report.maxCoordinateError,offset)
    const pixels=async(folder,expected)=>{
      const {width,height,data}=PNG.sync.read(await readFile('build/'+folder+'/'+n.name+'-'+key+'.png'))
      assert.equal(width,1140)
      assert.equal(height,740)
      assert.equal(sha(data),expected)
      return data
    }
    const [x,y]=await Promise.all([pixels('windows',n.hashes[key]),pixels('webgpu',w.hashes[key])])
    let sum=0,different=0
    for(let i=0;i<x.length;i+=4){
      const delta=Math.abs(x[i]-y[i])+Math.abs(x[i+1]-y[i+1])+Math.abs(x[i+2]-y[i+2])
      sum+=delta
      if(delta)different++
    }
    const mean=sum/(1140*740*3)
    assert.ok(mean<6,'Unexpected visual divergence '+n.name+' '+key+' '+mean)
    report.frames.push({name:n.name,step:key,offset,different,mean:+mean.toFixed(4),windows:n.hashes[key],web:w.hashes[key]})
  }
}
assert.equal(report.frames.length,32)
console.log(report.windows,report.web,'32 matched states, max coord error',report.maxCoordinateError,
  'max mean RGB difference',Math.max(...report.frames.map(r=>r.mean)))
await writeFile('build/platform-checks.json',JSON.stringify(report,null,2)+'\n')
