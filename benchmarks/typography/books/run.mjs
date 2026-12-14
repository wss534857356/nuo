import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {gzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
import os from 'node:os'
import {corpus,dir,sha} from './source.mjs'
import {runSuiteFile} from '../windows/run.mjs'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {meta,blocks,flow}=await corpus()
const args=process.argv.slice(2)
const pilot=args.includes('--pilot')
const out=pilot?dir+'pilot':'results'
await mkdir(out,{recursive:true})
const suite=join(dir,'books.js')
await build({absWorkingDir:process.cwd(),entryPoints:['suite.js'],outfile:suite,bundle:true,minify:true,format:'iife',
  platform:'browser',target:'es2022',legalComments:'inline'})
const src=await readFile(suite,'utf8')
const bina=await readFile('../../../runtime/dist/typography/web/scene.wasm')
const binc=await readFile('../build/port/pretext.wasm')
const hashes={suite:sha(src),chunks:meta.chunksSHA256,scene:sha(bina),port:sha(binc),
  native:sha(await readFile('../build/windows/bin/scene.dll')),dll:sha(await readFile('../build/port/pretext.dll')),
  host:sha(await readFile('../build/windows/bin/PaperHost.dll'))}
const b64=b=>b.toString('base64')
process.env.NATIVEUI_BENCH_TIMEOUT_MS??='900000'
const filter=pool=>args.some(k=>pool.includes(k))?pool.filter(k=>args.includes(k)):pool

async function runWeb(browser,config) {
  const page=await browser.newPage({viewport:{width:1016,height:761},deviceScaleFactor:1})
  try{
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',r=>r.request().url()==='https://paper.test/'?r.fulfill({
      status:200,contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><body></body></html>',
      headers:{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}
    }):r.abort())
    await page.goto('https://paper.test/')
    await page.addScriptTag({content:src})
    await page.evaluate(([a,c,config])=>{
      globalThis.bookInput=config
      globalThis.bookInstall(a,c)
      globalThis.bookWarm(config.engine)
    },[b64(bina),b64(binc),config])
    const cdp=await page.context().newCDPSession(page)
    const measure=async()=>{
      await cdp.send('HeapProfiler.collectGarbage')
      const {usedSize,backingStorageSize}=await cdp.send('Runtime.getHeapUsage')
      return {jsBytes:usedSize,backingBytes:backingStorageSize}
    }
    const before=await measure()
    await page.evaluate(()=>{globalThis.bookOutput=runSuite(bookInput)})
    const after=await measure()
    const result=await page.evaluate(()=>bookOutput)
    assert.deepEqual(errors,[])
    return {...result,before,after,browser:browser.version()}
  }finally{await page.close()}
}
await writeFile(join(out,'corpus.json'),JSON.stringify(meta,null,2)+'\n')
for(const platform of filter(['web','windows'])){
  const browser=platform==='web'?await launch():null
  try{
    for(const mode of filter(['reader','book','flow'])){
      for(const engine of filter(['pretext','wasm','ptx1'])){
        const key=[platform,mode,engine].join('-')
        const file=join(out,key+'.json')
        if(args.includes('--resume')){
          const existing=await readFile(file,'utf8').catch(()=>null)
          if(existing){
            const old=JSON.parse(existing)
            assert.deepEqual(old.hashes,hashes)
            assert.equal(old.body,meta.bodySHA256)
            console.log('Reusing',key)
            continue
          }
        }
        let corpus=mode==='flow'?flow:blocks
        if(pilot&&mode!=='reader')corpus=corpus.filter((_,i)=>i%64===0)
        const config={engine,mode,blocks:corpus}
        const at=new Date().toISOString()
        console.log('Start',at,key,corpus.length)
        const result=browser?await runWeb(browser,config):await runSuiteFile(config,suite)
        const data={platform,mode,engine,at,hashes,body:meta.bodySHA256,os:os.release(),cpu:os.cpus()[0].model,...result}
        if(result.records){
          const packed=gzipSync(JSON.stringify(result.records))
          assert.equal(result.records.length,corpus.length)
          data.recordsSha=sha(packed)
          await writeFile(join(out,key+'.json.gz'),packed)
          data.lineCounts=[0,1].map(i=>result.records.reduce((s,row)=>s+row[i][0],0))
          delete data.records
          console.log(key,'ms',Math.round(data.prepare),Math.round(data.layout),Math.round(data.resize),'lines',data.lineCounts,data.coverage)
        }else console.log(key,'jumps avg',data.jumps.reduce((a,b)=>a+b)/data.jumps.length,'ms',data.coverage)
        await writeFile(file,JSON.stringify(data,null,2)+'\n')
      }
    }
  }finally{await browser?.close()}
}
