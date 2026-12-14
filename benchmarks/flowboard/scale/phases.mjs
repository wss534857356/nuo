import { readFile,writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('..',import.meta.url)))
const file='build/scale-results/'+(process.env.LABEL||'phases')
const {env,raw}=JSON.parse(await readFile(file+'/raw.json','utf8'))
function median(data){
  data=data.sort((a,b)=>a-b)
  return (data[data.length>>1]+data[(data.length-1)>>1])/2
}
const groups={}
for(const r of raw){
  if (!r.target.startsWith('probe'))continue
  const name=[r.target,r.name,r.n].join('-')
  const g=groups[name]??=[]
  for(const s of r.samples) {
    if(s.empty)continue
    const p=s.detail
    const row={
      reactAndTree:p.compute-p.start,layoutPrep:p.packet-p.compute,puiPack:p.layout-p.packet,
      puiKernel:p.wasmEnd-p.wasm,puiTransfer:p.afterLayout-p.layout-(p.wasmEnd-p.wasm),
      readAndMap:p.render-p.afterLayout,writeWidgets:p.renderEnd-p.render,
      puiInputBytes:p.layoutN,widgetCount:p.renderN,
      total:p.done-p.start
    }
    if(r.target==='probeSkia'){
      row.rscPrepare=p.prepare-p.renderEnd
      row.rscInputBytes=p.prepareN
      row.raster=p.rasterEnd-p.raster
    }
    for(const [k,v] of Object.entries(row))
      assert.ok(Number.isFinite(v)&&v>=-1e-5,name+' '+k+' '+v)
    g.push(row)
  }
}
const result=Object.entries(groups).map(([test,rows])=>{
  const stats=Object.fromEntries(Object.keys(rows[0]).map(k=>[k,{
    mean:rows.reduce((a,x)=>a+x[k],0)/rows.length,median:median(rows.map(r=>r[k]))}]))
  console.log(test,rows.length,...Object.entries(stats).map(([k,s])=>k+'='+s.mean.toFixed(3)))
  return {test,samples:rows.length,stats}
})
assert.ok(result.length>0)
await writeFile(file+'/breakdown.json',JSON.stringify({env,result},null,2)+'\n')
