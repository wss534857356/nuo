// Reproduce every cross-host split disagreement for the original-line
// workload, using the corresponding raw text blocks in independent hosts.
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {gunzipSync} from 'node:zlib'
import {corpus,dir} from './source.mjs'
import {runSuiteFile} from '../windows/run.mjs'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {blocks,meta}=await corpus()
const summary=JSON.parse(await readFile('results/summary.json'))
const requests=[]
for(const engine of ['ptx1','pretext','wasm']){
  const load=async target=>JSON.parse(gunzipSync(await readFile('results/'+target+'-book-'+engine+'.json.gz')))
  const web=await load('web'),windows=await load('windows')
  const indices=web.flatMap((entry,index)=>entry[1].slice(0,3).some((n,j)=>n!==windows[index][1][j])?[index]:[])
  assert.equal(indices.length,summary.cross.book[engine][1].changed)
  for(const index of indices)requests.push({index,engine,text:blocks[index]})
}
const file=dir+'replay.js'
await build({absWorkingDir:process.cwd(),format:'iife',platform:'browser',target:'es2022',minify:true,bundle:true,outfile:file,
  stdin:{resolveDir:process.cwd(),contents:`
    import {installWeb,createEngine} from '../engines.js'
    globalThis.install=installWeb
    globalThis.runSuite=rows=>{
      const engines=new Map()
      return rows.map(({engine,text})=>{
        if(!engines.has(engine))engines.set(engine,createEngine(engine))
        const p=engines.get(engine).prepare({text,fontSize:16,lineHeight:21})
        const wide=p.layout(640).lines
        return {wide:wide.map(l=>[l.text,l.width]),lines:p.layout(320).lines.map(l=>[l.text,l.width])}
      })
    }
  `}})
const native=await runSuiteFile(requests,file)
const reader=await launch()
let web
try{
  const p=await reader.newPage({offline:true})
  await p.setContent('<!doctype html><html lang="zh-CN"><body></body></html>')
  await p.addScriptTag({path:file})
  web=await p.evaluate(([scene,port,rows])=>{
    install(scene,port)
    return runSuite(rows)
  },[(await readFile('../../../runtime/dist/typography/web/scene.wasm')).toString('base64'),
    (await readFile('../artifacts/pretext.wasm')).toString('base64'),requests])
}finally{await reader.close()}

const examples=requests.map(({index,engine,text},i)=>{
  const line=native[i].lines.findIndex((l,k)=>l[0]!==web[i].lines[k]?.[0])
  assert.ok(line>=0)
  const full=[native[i].lines[line][0],web[i].lines[line][0]].sort((a,b)=>b.length-a.length)[0]
  const sourceLine=web[i].wide.findIndex(row=>row[0]===full)
  const fullAdvances=sourceLine<0?null:[web[i],native[i]].map(item=>+item.wide[sourceLine][1].toFixed(6))
  const brief=([s,w])=>({characters:s.length,advance:+w.toFixed(5)})
  const original=text.replace(/\s+/g,'')
  for(const host of [native,web]){
    assert.ok(host[i].lines.map(([s])=>s).join('').replace(/\s+/g,'')===original,'Skipped or extra characters')
  }
  return {engine,work:meta.chapters.findLast(c=>c.index<=index).name,block:index+1,line:line+1,
    fullAdvances,web:brief(web[i].lines[line]),windows:brief(native[i].lines[line]),
    webLines:web[i].lines.length,windowsLines:native[i].lines.length}
})
await writeFile('results/replay.json',JSON.stringify(examples,null,2)+'\n')
console.log('Reproduced',examples.length,'block differences without losing any non-whitespace characters')
console.log(examples.slice(0,4))
