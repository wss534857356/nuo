import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {gunzipSync} from 'node:zlib'
import {sha,corpus} from './source.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const read=async file=>JSON.parse(await readFile('results/'+file+'.json','utf8'))
const {meta}=await corpus()
assert.deepEqual(meta,await read('corpus'))
const engines=['ptx1','pretext','wasm']
const platforms=process.argv.includes('--web')?['web']:['web','windows']
const records={}
const output={meta:{characters:meta.characters,words:meta.words,blocks:meta.blocks,works:meta.chapters.length}}
let source
function quantile(values,p){
  const data=values.slice().sort((a,b)=>a-b)
  return p===.5?(data[data.length/2-1]+data[data.length/2])/2:data[Math.ceil(p*data.length)-1]
}
function differences(a,b,widths=false){
  return [0,1].map(i=>{
    const changes=[]
    for(let j=0;j<a.length;j++){
      const first=a[j][i],other=b[j][i]
      if(first.slice(0,widths?4:3).some((v,n)=>v!==other[n])) changes.push(j)
    }
    return {changed:changes.length,firstIndices:changes.slice(0,10)}
  })
}
for(const platform of platforms){
  const summary={rows:[],matches:{},scans:{},reading:{}}
  output[platform]=summary
  const byEngine={}
  for(const id of engines){
    const data=byEngine[id]={}
    for(const mode of ['reader','book','flow']){
      const key=[platform,mode,id].join('-')
      const r=data[mode]=await read(key)
      assert.equal(r.body,meta.bodySHA256)
      assert.equal(r.hashes.chunks,meta.chunksSHA256)
      source??=r.hashes
      assert.deepEqual(r.hashes,source)
      const memory=Object.fromEntries(Object.keys(r.before).map(k=>[k,r.after[k]-r.before[k]]))
      if(mode==='reader'){
        assert.equal(r.jumps.length,40)
        summary.reading[id]={memory,coverage:r.coverage,checksum:r.checksum}
        continue
      }
      const packed=await readFile('results/'+key+'.json.gz')
      assert.equal(sha(packed),r.recordsSha)
      const signatures=records[key]=JSON.parse(gunzipSync(packed))
      assert.equal(signatures.length,meta.blocks)
      assert.deepEqual(r.lineCounts,[0,1].map(k=>signatures.reduce((n,s)=>n+s[k][0],0)))
      if(mode==='book')assert.ok(r.lineCounts[0]>=meta.lines)
      if(id==='wasm'){
        assert.equal(r.coverage.fallback,0)
        assert.equal(r.coverage.compiled,mode==='book'?meta.lines:meta.blocks)
      }
      if(r.count!==null)assert.equal(r.totalCount,r.lineCounts[1])
      summary.scans[mode]??={}
      summary.scans[mode][id]={lineCounts:r.lineCounts,memory,coverage:r.coverage,calls:r.calls}
    }
  }
  const row=(label,unit,get)=>{
    const values={label,unit}
    for(const id of engines){
      const n=get(byEngine[id],id)
      if(n!=null)assert.ok(Number.isFinite(n))
      values[id]=n==null?null:+n.toFixed(6)
    }
    summary.rows.push(values)
  }
  row('保留原行 · 首排','秒',d=>(d.book.prepare+d.book.layout)/1000)
  row('其中 · 分析与测量','秒',d=>d.book.prepare/1000)
  row('原行改宽 · 320 px','毫秒',d=>d.book.resize)
  row('连续正文 · 首排','秒',d=>(d.flow.prepare+d.flow.layout)/1000)
  row('正文改宽 · 320 px','毫秒',d=>d.flow.resize)
  row('正文只计行','毫秒',d=>d.flow.count)
  row('跳读一块 · P50','毫秒',d=>quantile(d.reader.jumps,.5))
  row('跳读一块 · P95','毫秒',d=>quantile(d.reader.jumps,.95))
  row('连续改宽 · 单块','毫秒/次',d=>quantile(d.reader.changes,.5))
  row('命中布局缓存','微秒/次',d=>1000*quantile(d.reader.hits,.5))
  row('原行扫描后 JS 堆增量','MiB',(_,id)=>summary.scans.book[id].memory.jsBytes/1048576)
  for(const mode of ['book','flow']){
    const key=platform+'-'+mode+'-'
    const base=records[key+'pretext']
    const compiled=differences(base,records[key+'wasm'],true)
    const ptx1=differences(base,records[key+'ptx1'])
    summary.matches[mode]={compiled,ptx1}
    assert.ok(compiled.every(d=>d.changed===0),'compiled line / width signatures disagree')
  }
  assert.equal(byEngine.pretext.reader.checksum,byEngine.wasm.reader.checksum)
  console.log(platform)
  console.table(summary.rows)
  console.log('differences',JSON.stringify(summary.matches))
}
if(platforms.length===2){
  const single=await read('single')
  assert.equal(single.source,meta.bodySHA256)
  assert.equal(single.rows[0].lineCount,meta.lines)
  output.single={...single,firstMs:single.prepareMs+single.rows[0].ms,
    heapMiB:(single.rows[0].memory.jsBytes-single.before.jsBytes)/1048576}
  output.cross={}
  for(const mode of ['book','flow']){
    output.cross[mode]={}
    for(const id of engines)output.cross[mode][id]=differences(records['web-'+mode+'-'+id],records['windows-'+mode+'-'+id])
  }
  console.log('cross',JSON.stringify(output.cross))
  await writeFile('results/summary.json',JSON.stringify(output,null,2)+'\n')
}
