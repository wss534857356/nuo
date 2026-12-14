import {fileURLToPath} from 'node:url'
import {readFile,writeFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {webSource} from './web.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const read=path=>readFile(path,'utf8')
const json=async path=>JSON.parse(await read(path))
const sha=x=>createHash('sha256').update(x).digest('hex')
// The published page already contains all three measured web inputs. Verify
// their original bytes before reusing them after a host rebuild or rename.
async function measuredSource(files) {
  const page=await read('index.html').catch(error=>{
    if(error.code==='ENOENT')return ''
    throw error
  })
  const saved=page.replaceAll('\r\n','\n').match(/<script>window\.abResults=[^\n]*;\n([\s\S]*?)\n;globalThis\.abSizes=startAB\("([A-Za-z0-9+/=]+)","([A-Za-z0-9+/=]+)"\);<\/script>/)
  if(saved && sha(saved[1])===files.suite.sha256 &&
     sha(Buffer.from(saved[2],'base64'))===files.scene.sha256 &&
     sha(Buffer.from(saved[3],'base64'))===files.port.sha256) {
    console.log('Verified recorded suite and both Wasm inputs in the standalone page')
    return saved[1]+'\n;globalThis.abSizes=startAB("'+saved[2]+'","'+saved[3]+'");'
  }
  // A fresh measurement may intentionally use a newer build.
  for(const [key,path] of Object.entries({
    suite:'build/suite.js',port:'build/port/pretext.wasm',scene:'../../runtime/dist/typography/web/scene.wasm',
  })) assert.equal(sha(await readFile(path)),files[key].sha256,'Cannot match measured '+key)
  return webSource()
}
const ids=['ptx1','pretext','wasm']
const labels=[
  ['prepare','初次准备 · 32 段','ms/段',1],
  ['mixed','混排改宽 · 87 字符','μs/次',1000],
  ['long','长文改宽 · 3,696 字符','μs/次',1000],
  ['batch','批量改宽 · 64 段','ms/批',1],
  ['cache','同宽缓存命中','μs/次',1000],
  ['count','长文只算行数','μs/次',1000],
  ['rich','富文本 · JS 单项','μs/次',1000],
]
const median=a=>{
  const s=a.slice().sort((x,y)=>x-y)
  return +((s[(s.length-1)>>1]+s[s.length>>1])/2).toFixed(5)
}
const points=a=>({median:median(a),min:+Math.min(...a).toFixed(5),max:+Math.max(...a).toFixed(5)})
function stats(records) {
  return {total:records.length,portCases:records.filter(r=>r.port).length,
    portExact:records.filter(r=>r.port&&r.portExact).length,ptxSame:records.filter(r=>r.ptxSame).length}
}
const output={rounds:6}
let prior,files
for(const target of ['web','windows']){
  const data=await json('results/'+target+'.json')
  const compressed=await readFile('results/'+target+'-cases.json.gz')
  assert.equal(data.casesSHA256,sha(compressed))
  const records=JSON.parse(gunzipSync(compressed))
  assert.equal(data.rounds.length,output.rounds)
  files??=data.manifest.files
  for(const key of ['suite','port','scene'])assert.deepEqual(data.manifest.files[key],files[key])
  const rows=labels.map(([key,label,unit,factor])=>{
    const values={}
    const range={}
    for(const id of ids) {
      const samples=data.rounds.map(r=>r[id].rows[key]).filter(Boolean)
      if(!samples.length){values[id]=null;continue}
      assert.equal(samples.length,output.rounds)
      range[id]=points(samples.map(v=>v.perOp*factor))
      values[id]=range[id].median
    }
    return {key,label,unit,...values,range}
  })
  const memory={}
  for(const id of ids){
    memory[id]={}
    for(const key of Object.keys(data.memory[0][id].before)){
      memory[id][key]=points(data.memory.map(r=>r[id].after[key]-r[id].before[key]))
    }
  }
  const groups={}
  for(const group of ['sweep','stress','ellipsis'])groups[group]=stats(records.filter(r=>r.group===group))
  const checks=stats(records)
  assert.equal(checks.portCases,checks.portExact)
  output[target]={checks,groups,rows,memory}
  console.log(target,JSON.stringify(checks))
  for(const {key,ptx1,pretext,wasm} of rows)console.log(key,ptx1,pretext,wasm)
  if(prior) {
    output.cross=Object.fromEntries(ids.map((id,i)=>[id,records.filter((r,j)=>
      JSON.stringify(r.lines[i])===JSON.stringify(prior[j].lines[i])).length]))
  }
  prior=records
}
const source=await measuredSource(files)
output.portBytes=files.port.bytes
output.portLinearBytes=(await json('results/web.json')).webSizes.portLinearBytes
await writeFile('results/summary.json',JSON.stringify(output,null,2)+'\n')
const template=await read('playground/index.html')
const license=await read('port/LICENSE.pretext')
const safe=s=>s.replace(/<\/script/gi,'<\\/script')
const tag='<!--AB_BUNDLE-->'
assert.equal(template.split(tag).length,2)
const embed='<!--\n'+license.replaceAll('--','- -')+'\n-->\n<script>window.abResults='+JSON.stringify(output)+';\n'+safe(source)+'</script>'
await writeFile('index.html',template.replace(tag,()=>embed))
