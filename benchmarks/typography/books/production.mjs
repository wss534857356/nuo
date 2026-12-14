// Verify the production Pretext adapter against the recorded B results on
// each platform. This tests paragraph construction, not UI painting or speed.
import { readFile,writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { corpus,dir,sha } from './source.mjs'
import { launch } from '../../../runtime/tests/browser-host/edge.mjs'
import { runSuiteFile } from '../windows/run.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {meta,blocks}=await corpus()
const expected=JSON.parse(await readFile('results/corpus.json'))
assert.equal(meta.chunksSHA256,expected.chunksSHA256)
const results={source:meta.bodySHA256,blocks:blocks.length,widths:[640,320]}
for (const platform of ['web','windows']) {
  const win=platform==='windows'
  const filename=dir+'production-'+platform+'.js'
  await build({absWorkingDir:process.cwd(),bundle:true,format:'iife',platform:'browser',target:'es2022',
    outfile:filename,inject:win?['../../../runtime/packages/platform-windows/pretext-env.ts']:[],
    stdin:{resolveDir:process.cwd(),contents:`
      import {pretextParagraph} from '../../../runtime/packages/renderer/pretext.ts'
      const host={
        fontFamily:()=>typeof document==='undefined'?'"Segoe UI","Microsoft YaHei UI"':'"Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif',
        textLocale:()=> 'zh-CN'
      }
      globalThis.runSuite=blocks=>blocks.map(text=>{
        const p=pretextParagraph(host,{text},{fontSize:16,weight:400,wrap:true,lineHeight:21},[0,0,0,0])
        return [640,320].map(width=>{
          const out=p.layout(width)
          if(out.engine!=='pretext')throw Error('Wrong engine')
          // Independent implementation of the stored line and advance signatures.
          let a=0x811c9dc5,b=5381,c=0
          for(const line of out.lines){
            const s=line.text+'\\n'
            for(let i=0;i<s.length;i++){
              a=Math.imul(a^s.charCodeAt(i),16777619)
              b=Math.imul(b,33)^s.charCodeAt(i)
            }
            c=(Math.imul(c,31)+Math.round(line.width*1e6))|0
          }
          return [out.lines.length,a>>>0,b>>>0,c>>>0]
        })
      })
    `}})
  let actual
  if(win) actual=await runSuiteFile(blocks,filename)
  else {
    const browser=await launch()
    try {
      const page=await browser.newPage({offline:true})
      await page.setContent('<html lang="zh-CN"><body></body></html>')
      await page.addScriptTag({path:filename})
      actual=await page.evaluate(data=>runSuite(data),blocks)
    }finally{await browser.close()}
  }
  const file='results/'+platform+'-book-pretext.json'
  const packed=await readFile(file+'.gz')
  assert.equal(sha(packed),JSON.parse(await readFile(file)).recordsSha)
  const records=JSON.parse(gunzipSync(packed))
  assert.equal(actual.length,blocks.length)
  const checks=results.widths.map((width,k)=>{
    const diff=actual.flatMap((pair,i)=>pair[k].every((v,j)=>v===records[i][k][j])?[]:[i])
    return {width,matched:blocks.length-diff.length,firstDifferences:diff.slice(0,10)}
  })
  console.log(platform,checks)
  results[platform]=checks
  assert.ok(checks.every(r=>r.matched===blocks.length),platform+' diverged from the B baseline')
}
await writeFile('results/production.json',JSON.stringify(results,null,2)+'\n')
