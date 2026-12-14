import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { launch } from '../../runtime/tests/browser-host/edge.mjs'

const dir=fileURLToPath(new URL('.',import.meta.url))
export async function webSource(){
  const script=await readFile(dir+'build/suite.js','utf8')
  const scene=(await readFile(dir+'../../runtime/dist/typography/web/scene.wasm')).toString('base64')
  const port=(await readFile(dir+'build/port/pretext.wasm')).toString('base64')
  return script+'\n;globalThis.abSizes=startAB("'+scene+'","'+port+'");'
}
export async function openWeb(){
  const src=await webSource()
  const browser=await launch()
  async function run(config) {
    const page=await browser.newPage({viewport:{width:1100,height:800},deviceScaleFactor:1,offline:true})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    try{
      await page.setContent('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body></body></html>')
      await page.addScriptTag({content:src})
      await page.evaluate(()=>document.fonts.ready)
      if(config.mode==='memory'){
        const cdp=await page.context().newCDPSession(page)
        const measure=async()=>{
          await cdp.send('HeapProfiler.collectGarbage')
          const {usedSize,backingStorageSize}=await cdp.send('Runtime.getHeapUsage')
          return {jsBytes:usedSize,backingBytes:backingStorageSize}
        }
        await page.evaluate(engine=>runSuite({mode:'preheat',engine}),config.engine)
        const before=await measure()
        const proof=await page.evaluate(engine=>runSuite({mode:'retain',engine}),config.engine)
        const after=await measure()
        return {before,after,...proof}
      }
      const result=await page.evaluate(cfg=>runSuite(cfg),config)
      assert.deepEqual(errors,[])
      return {...result,webSizes:await page.evaluate(()=>globalThis.abSizes)}
    }finally{await page.close()}
  }
  return {run,version:browser.version(),close:()=>browser.close()}
}
