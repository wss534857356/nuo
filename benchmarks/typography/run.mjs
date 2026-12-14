import assert from 'node:assert/strict'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {gzipSync} from 'node:zlib'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {openWeb} from './web.mjs'
import {runWindows} from './windows/run.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const manifest=JSON.parse(await readFile('build/manifest.json'))
const targets=process.argv.slice(2)
const engine=['ptx1','pretext','wasm']
const orders=['012','120','201','210','021','102']
const sha=data=>createHash('sha256').update(data).digest('hex')
await mkdir('results',{recursive:true})
assert.equal(sha(await readFile('build/suite.js')),manifest.files.suite.sha256)
assert.equal(sha(await readFile('build/port/pretext.wasm')),manifest.files.port.sha256)
assert.equal(sha(await readFile('build/port/pretext.dll')),manifest.files.dll.sha256)
assert.equal(sha(await readFile('../../runtime/dist/typography/web/scene.wasm')),manifest.files.scene.sha256)
for(const platform of ['web','windows']){
  if(targets.length && !targets.includes(platform))continue
  const native=platform==='windows'
  const web=native?null:await openWeb()
  const run=native?runWindows:web.run
  try{
    const data={
      platform,date:new Date().toISOString(),node:process.version,os:os.release(),cpu:os.cpus()[0].model,
      version:web?.version??'PaperHost (ClearScript V8)',manifest,orders,rounds:[],memory:[]
    }
    if(native){
      data.windows=JSON.parse(await readFile('build/windows/build.json'))
      assert.equal(data.windows.hashes['scene.dll'],manifest.files.native.sha256)
    }
    const {records,coverage,webSizes,availability}=await run({mode:'check'})
    assert.equal(records.length,965)
    assert.ok(records.every(r=>r.portExact),'JS and port disagree')
    assert.ok(records.filter(r=>r.group==='sweep').every(r=>r.port),'standard cases took fallback')
    data.coverage=coverage
    data.webSizes=webSizes
    data.availability=availability
    console.log(platform,'compiled cases',records.filter(r=>r.port).length,'/',records.length)
    const pack=gzipSync(JSON.stringify(records))
    data.casesSHA256=sha(pack)
    await writeFile('results/'+platform+'-cases.json.gz',pack)
    // All permutations, one fresh page/process per engine and round.
    for(const [round,order] of orders.entries()){
      const all={}
      for(const k of order) {
        const id=engine[k]
        const output=await run({mode:'time',engine:id,round})
        for(const [key,row] of Object.entries(output.rows)){
          if(id==='wasm') {
            assert.equal(row.coverage.fallback,0,'mixing JS fallback in '+key)
            assert.ok(row.coverage.compiled>0)
          }
          assert.ok(row.elapsed>0 && row.n>0)
        }
        all[id]=output
      }
      for(const [key,item] of Object.entries(all.wasm.rows)){
        assert.equal(item.checksum,all.pretext.rows[key].checksum,'port output differs on '+key)
        assert.equal(item.n,all.pretext.rows[key].n)
      }
      data.rounds.push(all)
      console.log(platform,'round',round+1,'mixed μs',...engine.map(id=>(all[id].rows.mixed.perOp*1000).toFixed(2)))
      await writeFile('build/'+platform+'-progress.json',JSON.stringify(data))
    }
    for(const order of orders.slice(0,3)){
      const all={}
      for(const k of order) {
        const id=engine[k]
        all[id]=await run({mode:'memory',engine:id})
        if(id==='wasm') assert.equal(all[id].coverage.fallback,0)
      }
      assert.equal(all.wasm.checksum,all.pretext.checksum)
      data.memory.push(all)
    }
    await writeFile('results/'+platform+'.json',JSON.stringify(data,null,2)+'\n')
  }finally{await web?.close()}
}
