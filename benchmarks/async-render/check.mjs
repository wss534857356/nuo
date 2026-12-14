import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import os from 'node:os'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const { chromium } = createRequire(new URL('../../runtime/package.json',import.meta.url))('playwright-core')
const smoke = process.argv.includes('--smoke')
const pairs = smoke ? 1 : Number(process.env.PAIRS || 4)
assert.ok(Number.isInteger(pairs) && pairs > 0 && pairs <= 30)
const viewport = { width:1280, height:970 }
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const browser = await chromium.launch({headless:true,args:['--mute-audio'],...(process.env.NUO_BROWSER?
  {executablePath:process.env.NUO_BROWSER}:{channel:'msedge'})})
const environment = {utc:new Date().toISOString(),cpu:os.cpus()[0].model,os:os.release(),
  node:process.version,browser:browser.version(),viewport,pairs,offline:true}
const median = list => {
  const a=[...list].sort((a,b)=>a-b)
  return (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)]) / 2
}

try {
  const manifest=JSON.parse(await readFile('build/manifest.json','utf8'))
  for (const [name,field] of [['host.js','host'],['scene.wasm','scene.wasm'],
    ['canvaskit.js','canvaskit.js'],['canvaskit.wasm','canvaskit.wasm']]) {
    assert.equal(sha(await readFile('../../runtime/dist/counter/web/'+name)),manifest[field],
      'Build is stale for '+name)
  }
  const ctx=await browser.newContext({viewport,offline:true,deviceScaleFactor:1})
  const page=await ctx.newPage()
  const cdp=await ctx.newCDPSession(page)
  page.setDefaultTimeout(22000)
  const workers=[],errors=[],external=[],runs=[],pending=[]
  page.on('worker',w=>workers.push(w))
  page.on('pageerror',err=>errors.push(err.message))
  page.on('console',entry=>{ if(entry.type()==='error')errors.push(entry.text().slice(0,180)) })
  page.on('request',request=>{if(/^https?:/.test(request.url())) external.push(request.url())})
  // The automation clock runs outside the page. A real browser click enters
  // the parent document even while the app event handler occupies its thread.
  let point
  await page.exposeFunction('sampleStarted', ({mode,triggered})=>{
    pending.push(sleep(270).then(async()=>{
      const sent=Date.now()
      const event={x:point.x,y:point.y,button:'left',clickCount:1}
      await cdp.send('Input.dispatchMouseEvent',{...event,type:'mousePressed',buttons:1})
      await cdp.send('Input.dispatchMouseEvent',{...event,type:'mouseReleased',buttons:0})
      return {mode,triggered,sent}
    }))
  })
  await page.addInitScript(()=>{
    window.addEventListener('nuo-benchmark-start',e=>{void window.sampleStarted(e.detail)})
  })
  await page.goto(pathToFileURL(resolve('build/index.html')).href)
  await page.waitForFunction(()=>!document.getElementById('compare').disabled)
  const error=()=>page.locator('#error').textContent()
  assert.equal(await error(),'')
  const tap=await page.locator('#tap').boundingBox()
  point={x:Math.round(tap.x+20),y:Math.round(tap.y+20)}
  for(let round=1;round<=pairs;round++) {
    for(const mode of (round%2 ? ['main','worker'] : ['worker','main'])) {
      const i=runs.length
      await page.locator('[data-mode="'+mode+'"] .again').click()
      await page.waitForFunction(()=>!window.demo.busy)
      assert.equal(await error(),'')
      const probe=await pending[i]
      assert.equal(probe?.mode,mode)
      await page.waitForFunction(n=>window.demo.clicks.length>=n,i+1)
      const {sample,click,app}=await page.evaluate(i=>({
        sample:window.demo.results[i],click:window.demo.clicks[i],
        app:document.querySelector('iframe').contentDocument.querySelector('script[data-module="app.js"]').textContent
      }),i)
      assert.equal(sha(app),manifest.app)
      assert.equal(sample.mode,mode)
      assert.equal(sample.thread,mode)
      assert.equal(sample.triggered,probe.triggered)
      assert.equal(sample.count,1000)
      assert.ok(sample.duration>=990)
      assert.ok(click.trusted)
      assert.equal(sample.matches,1000)
      assert.deepEqual(sample.history.map(f=>[f.revision,f.kind,f.bytes,f.rects,f.matches]),
        [[1,1,28044,1000,1000],[2,1,28044,1000,1000],[3,6,72,1000,1000]])
      for(const frame of sample.history){
        assert.equal(frame.session,sample.history[0].session)
        assert.equal(frame.view,sample.history[0].view)
      }
      assert.equal(sample.history.at(-1).raster,'dirty')
      const inside=t=>t>sample.start && t<sample.end
      const clickDuring=inside(click.at)
      const sentDuring=inside(probe.sent)
      if(mode==='main'){
        assert.equal(sample.frames,0)
        assert.equal(sample.ticks,0)
        assert.equal(sample.sentDuring,false)
        assert.equal(clickDuring,false)
      } else {
        assert.ok(sample.frames>0 && sample.ticks>0)
        assert.equal(sample.sentDuring,true)
        assert.equal(clickDuring,true)
      }
      assert.equal(sample.callbackDuring,false)
      assert.equal(sentDuring,true,'CDP must submit the physical input within the workload')
      assert.deepEqual(errors,[])
      const row={round,...sample,click,clickSent:probe.sent,clickDuring,
        clickLatencyMs:click.at-probe.sent,clickScheduledMs:probe.sent-sample.triggered}
      runs.push(row)
      console.log(round,mode,'frames',row.frames,'timer',row.ticks,'DOM click during',row.clickDuring,'verified pixels',row.matches)
    }
  }
  assert.deepEqual(external,[])
  assert.equal(workers.length,pairs)
  const summary={}
  for(const mode of ['main','worker']){
    const samples=runs.filter(r=>r.mode===mode)
    const metrics={}
    for(const key of ['duration','frames','ticks','late','replyDelay','totalDelay','clickLatencyMs','clickScheduledMs']){
      const values=samples.map(s=>s[key])
      metrics[key]={median:median(values),min:Math.min(...values),max:Math.max(...values)}
    }
    summary[mode]={...metrics,clicksDuring:samples.filter(s=>s.clickDuring).length,
      callbacksDuring:samples.filter(s=>s.callbackDuring).length}
  }
  const report={environment,manifest,summary,runs}
  console.log(JSON.stringify(summary,null,2))
  const directory=smoke?'build/':''
  await page.screenshot({path:directory+'preview.png',fullPage:true})
  for(const width of [390,320,768]){
    await page.setViewportSize({width,height:844})
    await page.waitForTimeout(150)
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth))
    assert.ok(await page.evaluate(()=>document.getElementById('clock').offsetHeight<100))
    await page.screenshot({path:'build/preview-'+width+'.png',fullPage:true})
  }
  assert.deepEqual(errors,[])
  await writeFile(directory+'results.json',JSON.stringify(report,null,2)+'\n')
} finally { await browser.close() }
