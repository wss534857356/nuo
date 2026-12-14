// Controlled scheduler test, separate from the production Flowboard gestures.
// Same Worker, startTransition and output. Move only the synthetic work.
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {dir,htmlFor,sha} from './fixture.mjs'
import {business} from './workload.mjs'

process.chdir(dir)
const data=JSON.parse(await readFile('build/input.json','utf8'))
const result={host:data.hashes.host,code:sha(business.toString()),runs:[]}
const browser=await launch()
result.browser=browser.version()
async function run(split){
  const page=await browser.newPage({viewport:{width:840,height:540},offline:true})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(9000)
  try{
    const file='build/compute-'+(split?'split':'single')+'.html'
    const apps={batch:'('+business.toString()+')('+split+')'}
    await writeFile(file,htmlFor({...data,apps},'worker','batch'))
    await page.goto(pathToFileURL(file).href)
    await page.locator('#app[data-ready=true][data-render=worker]').waitFor()
    assert.equal(await page.locator('[data-testid^="tile-"]').count(),200)
    await page.evaluate(()=>{
      const now=()=>performance.timeOrigin+performance.now()
      const q=id=>document.querySelector('[data-testid='+id+']')
      const events=window.events=[]
      const record=()=>{
        const status=q('status').textContent
        if(events.at(-1)?.status!==status)
          events.push({status,time:now(),...JSON.parse(q('trace').textContent)})
      }
      record()
      new MutationObserver(record).observe(document.querySelector('#app'),{subtree:true,childList:true,characterData:true})
      document.addEventListener('click',e=>{
        if(e.isTrusted && e.target.closest('[data-testid=pick]'))window.sent=now()
      },true)
    })
    const pick=await page.getByTestId('pick').boundingBox()
    await page.getByTestId('batch').click()
    await delay(60)
    await page.mouse.click(pick.x+pick.width/2,pick.y+pick.height/2)
    await page.waitForFunction(()=>window.events.at(-1).status==='1/1')
    const {events,sent}=await page.evaluate(()=>({events:window.events,sent:window.sent}))
    assert.deepEqual(errors,[])
    const last=events.at(-1)
    const urgent=events.find(e=>e.status.endsWith('/1'))
    assert.ok(last.first<sent && sent<last.last,'selection must arrive during card computation')
    assert.ok(urgent.time>=sent && urgent.count>0)
    assert.ok(last.count>=200)
    const record={split,sent,events,selectionMs:urgent.time-sent,selectionBeforeFinish:urgent.time<last.last}
    console.log(split?'split':'single',record.selectionMs,'ms',events.map(e=>e.status),last.count,'calculations')
    result.runs.push(record)
  }finally{await page.close()}
}
try{
  for(const split of [false,true,true,false,true,false,false,true])await run(split)
  await writeFile('compute.json',JSON.stringify(result,null,2)+'\n')
}finally{await browser.close()}
