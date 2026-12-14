import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import os from 'node:os'
import {dir,start} from './server.mjs'

const viewport={width:1140,height:740}
const rounds=8
const frozen=process.argv.includes('--frozen')
const out=join(dir,frozen?'../build/lazy-replay/results':'../build/lazy-candidate/results')
await mkdir(out,{recursive:true})
const {server,files,base}=await start([],frozen)
const browser=await chromium.launch({headless:true,...(process.env.PAPER_BROWSER?
  {executablePath:process.env.PAPER_BROWSER}:{channel:'msedge'})}).catch(error=>{server.close();throw error})
const raw=[]
const env={started:new Date().toISOString(),browser:browser.version(),os:os.release(),cpu:os.cpus()[0].model,
  node:process.version,viewport,dpr:1,rounds,cache:'new context, Network.setCacheDisabled, no-store',gzip:6}
const marker=()=>{
  const observer=new MutationObserver(()=>{
    if(!document.querySelector('[data-testid=card-c]')||document.querySelectorAll('[data-testid^=edge-]').length<3)return
    observer.disconnect()
    document.fonts.ready.then(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const r=document.querySelector('[data-testid=card-c]').getBoundingClientRect()
      if(r.width>0&&r.height>0)window.readyAt=performance.now()
    })))
  })
  observer.observe(document,{subtree:true,childList:true})
}

async function measure(target,round){
  const ctx=await browser.newContext({viewport,deviceScaleFactor:1,serviceWorkers:'block'})
  try{
    const page=await ctx.newPage(), url=base+target+'/'
    page.setDefaultTimeout(10000)
    const cdp=await ctx.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.setCacheDisabled',{cacheDisabled:true})
    const requested=[],errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('response',r=>{if(!r.ok())errors.push(r.status()+' '+r.url())})
    page.on('request',r=>{
      if(r.url().startsWith(url))requested.push(r.url().slice(url.length)||'index.html')
      else if(/^https?:/.test(r.url()))errors.push(r.url())
    })
    await page.addInitScript(marker)
    await page.goto(url)
    await page.waitForFunction(()=>window.readyAt)
    const timing=await page.evaluate(()=>({
      readyMs:window.readyAt, loadMs:performance.getEntriesByType('navigation')[0].loadEventEnd,
      canvasKit:typeof window.CanvasKitInit==='function',cards:document.querySelectorAll('[data-testid^=card-]').length,
      edges:document.querySelectorAll('[data-testid^=edge-]').length
    }))
    assert.equal(timing.cards,5);assert.equal(timing.edges,3)
    assert.equal(timing.canvasKit,target==='eager')
    const get=id=>page.getByTestId(id)
    async function point(id){
      const r=await get(id).boundingBox()
      return [r.x+r.width/2,r.y+r.height/2]
    }
    const [x,y]=await point('card-c')
    assert.deepEqual([x,y],[570,376])
    if(round===1)await page.screenshot({path:join(out,target+'.png')})
    // Input checks run after the navigation marker. No timed mouse loops.
    await page.mouse.move(...await point('port-c-r'));await page.mouse.down()
    await page.mouse.move(...await point('card-e'),{steps:6})
    await get('preview').waitFor();await page.mouse.up()
    await get('edge-c-e').waitFor();await get('undo').click()
    await get('edge-c-e').waitFor({state:'detached'})
    const curve=()=>get('edge-c-d').locator('path').getAttribute('d')
    const before=await curve()
    await page.mouse.move(x,y);await page.mouse.down()
    await page.mouse.move(x+60,y+36,{steps:6});await page.mouse.up()
    const moved=await point('card-c')
    assert.deepEqual(moved,[x+60,y+36]);assert.notEqual(await curve(),before)
    await get('reset').click();assert.deepEqual(await point('card-c'),[x,y]);assert.equal(await curve(),before)
    for(const file of ['canvaskit.js','canvaskit.wasm','scene.wasm']){
      assert.equal(requested.filter(n=>n===file).length,Number(target==='eager'||file==='scene.wasm'),file)
    }
    assert.deepEqual(errors,[])
    const bodyBytes=requested.reduce((sum,name)=>sum+files[target][name].served,0)
    const result={round,target,...timing,requested,bodyBytes,center:[x,y],moved,linkedAndUndone:true,reset:true}
    raw.push(result)
    console.log(round,target,timing.readyMs.toFixed(2),bodyBytes)
  }finally{await ctx.close()}
}
function median(values){
  const a=values.slice().sort((a,b)=>a-b)
  return (a[3]+a[4])/2
}
function stats(target){
  const rows=raw.filter(row=>row.target===target)
  const times=rows.map(row=>row.readyMs)
  const sizes=rows.map(row=>row.bodyBytes)
  return {medianReadyMs:median(times),minMs:Math.min(...times),maxMs:Math.max(...times),
    medianBodyBytes:median(sizes),minBytes:Math.min(...sizes),maxBytes:Math.max(...sizes)}
}
try{
  console.log(env.started)
  for(let i=1;i<=rounds;i++){
    for(const target of i%2?['eager','lazy']:['lazy','eager'])await measure(target,i)
  }
  const eager=stats('eager'),lazy=stats('lazy')
  const deltas=raw.filter(r=>r.target==='eager').map(a=>a.readyMs-raw.find(b=>b.round===a.round&&b.target==='lazy').readyMs)
  const summary={eager,lazy,medianPairDeltaMs:median(deltas),fasterPairs:deltas.filter(v=>v>0).length}
  env.finished=new Date().toISOString()
  await writeFile(join(out,'results.json'),JSON.stringify({env,summary,raw,files},null,2)+'\n')
  console.log(env.finished,summary)
}finally{await browser.close();server.close()}
