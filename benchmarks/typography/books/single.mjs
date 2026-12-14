// A separate capacity probe. No chunking, normalization or Nuo wrapper.
import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {writeFile,mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {corpus} from './source.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {chromium}=createRequire(new URL('../../../runtime/package.json',import.meta.url))('playwright-core')
const {meta,blocks}=await corpus()
const code=await build({absWorkingDir:process.cwd(),write:false,format:'iife',bundle:true,minify:true,target:'es2022',
  stdin:{resolveDir:process.cwd(),contents:`import {prepareWithSegments,layout,layoutWithLines,setLocale} from '@chenglou/pretext'
    setLocale('zh-CN')
    globalThis.pt={prepareWithSegments,layout,layoutWithLines}`}})
const executablePath=process.env.NUO_BROWSER || process.env.PAPER_BROWSER
const browser=await chromium.launch({...(executablePath ? {executablePath}:{channel:'msedge'}),
  headless:true,args:['--mute-audio','--js-flags=--max-old-space-size=768']})
const timer=setTimeout(()=>browser.close(),150000)
try{
  const page=await browser.newPage({offline:true,deviceScaleFactor:1})
  const cdp=await page.context().newCDPSession(page)
  async function memory() {
    await cdp.send('HeapProfiler.collectGarbage')
    const {usedSize:jsBytes,backingStorageSize:backingBytes}=await cdp.send('Runtime.getHeapUsage')
    return {jsBytes,backingBytes}
  }
  await page.setContent('<html lang="zh-CN"><body></body></html>')
  await page.addScriptTag({content:code.outputFiles[0].text})
  await page.evaluate(text=>{globalThis.source=text},blocks.join('\n'))
  const before=await memory()
  const prep=await page.evaluate(()=>{
    const t=performance.now()
    globalThis.book=pt.prepareWithSegments(source,'400 16px "Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif',{whiteSpace:'pre-wrap'})
    return {prepareMs:performance.now()-t,segments:book.segments.length,simple:book.simpleLineWalkFastPath}
  })
  const prepared=await memory()
  const rows=[]
  for(const width of [640,320]){
    const result=await page.evaluate(width=>{
      const t=performance.now()
      globalThis.lines=pt.layoutWithLines(book,width,21)
      const ms=performance.now()-t
      const begin=performance.now()
      const count=pt.layout(book,width,21)
      const countMs=performance.now()-begin
      return {width,ms,lineCount:lines.lineCount,count:count.lineCount,countMs}
    },width)
    assert.equal(result.lineCount,result.count)
    result.memory=await memory()
    rows.push(result)
    await page.evaluate(()=>{globalThis.lines=null})
    await memory()
  }
  const report={browser:browser.version(),source:meta.bodySHA256,characters:meta.characters,
    mode:'pre-wrap',...prep,before,prepared,rows}
  await mkdir('results',{recursive:true})
  await writeFile('results/single.json',JSON.stringify(report,null,2)+'\n')
  console.log(report)
}finally{clearTimeout(timer);await browser.close()}
