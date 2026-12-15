// Main vs Worker, holding the existing 200-card business function fixed.
// Schedule the second click outside the renderer so a blocked main thread
// can't move the start of the measurement past its own synchronous loop.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import os from 'node:os'
import { launch } from '../../../runtime/tests/browser-host/edge.mjs'
import { business } from './workload.mjs'

const dist = new URL('../../../runtime/dist/flowboard/web/', import.meta.url)
const read = (file, encoding = 'utf8') => readFile(new URL(file, dist), encoding)
const sha = value => createHash('sha256').update(value).digest('hex')
const escape = value => value.replace(/<\/script/gi, '<\\/script')
const host = await read('host.js'), css = await read('style.css'), wasm = await read('scene.wasm', null)
const source = business.toString()
const markup = (await read('index.html'))
  .replace('<link rel="stylesheet" href="style.css">', () => '<style>' + css + '</style>')
  .replace('<script data-nuo-entry src="host.js"></script>', () =>
    '<script type="application/octet-stream" data-wasm="scene.wasm">' + wasm.toString('base64') + '</script>' +
    '<script type="application/octet-stream" data-module="app.js">__BUSINESS__</script>' +
    '<script data-nuo-entry="__RENDER__">' + escape(host) + '</script>')
assert.ok(markup.includes('__RENDER__') && markup.includes('__BUSINESS__'))

const viewport = {width:840,height:540}
const waitMs = 60
// Each cell appears in every ordinal position. Each ordered pair of
// distinct cells occurs exactly once as neighbors inside these rounds.
const cells = ['main-loop', 'worker-loop', 'main-split', 'worker-split']
const order = [[0,1,3,2], [1,2,0,3], [2,3,1,0], [3,0,2,1]]
const app = split => '(' + source + ')(' + split + ')'
const browser = await launch()
const report = {
  environment: {
    utc:new Date().toISOString(), browser:browser.version(), node:process.version,
    os:os.release(), cpu:os.cpus()[0].model, viewport, dpr:1, waitMs,
    order:order.map(row=>row.map(i=>cells[i])),
  },
  sha256: {host:sha(host), wasm:sha(wasm), style:sha(css), code:sha(source),
    loop:sha(app(false)), split:sha(app(true))},
  runs:[], summary:{},
}

async function sample(cell,round) {
  const [engine,mode] = cell.split('-')
  const page = await browser.newPage({viewport,deviceScaleFactor:1,offline:true})
  page.setDefaultTimeout(8000)
  try {
    const errors = []
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(/^https?:/.test(r.url())) errors.push(r.url())})
    const html = markup.replace('__RENDER__',engine)
      .replace('__BUSINESS__',()=>escape(app(mode==='split')))
    await page.setContent(html)
    await page.locator('#app[data-ready=true]').waitFor()
    assert.equal(await page.locator('#app').getAttribute('data-render'),engine)
    assert.equal(page.workers().length,engine==='worker'?1:0)
    const tiles = page.locator('[data-testid^="tile-"]')
    const verifyTiles = async color => {
      const checks=await tiles.evaluateAll((nodes,color)=>nodes.every((node,i)=>{
        const r=node.getBoundingClientRect()
        return node.dataset.testid==='tile-'+i && r.width===34 && r.height===30 &&
          r.left===16+(i%20)*40 && r.top===90+Math.floor(i/20)*36 &&
          getComputedStyle(node).backgroundColor===color
      }),color)
      assert.equal(await tiles.count(),200)
      assert.ok(checks,cell+' tile geometry or color mismatch')
    }
    await verifyTiles('rgb(193, 214, 207)')
    const pick = await page.getByTestId('pick').boundingBox()
    const cdp = await page.context().newCDPSession(page)
    const pointer = {x:pick.x+pick.width/2,y:pick.y+pick.height/2,button:'left',clickCount:1}
    let submission
    await page.exposeFunction('armExternalClick',start=>{
      submission = (async()=>{
        const due=start+waitMs
        while(Date.now()<due) await delay(Math.max(1,Math.ceil(due-Date.now())))
        const sent=Date.now()
        // Enqueue both halves in order. Do not wait for main-thread handling
        // of mousedown to schedule the mouseup that generates the click.
        await Promise.all([
          cdp.send('Input.dispatchMouseEvent',{...pointer,type:'mousePressed',buttons:1}),
          cdp.send('Input.dispatchMouseEvent',{...pointer,type:'mouseReleased',buttons:0}),
        ])
        return sent
      })()
    })
    await page.evaluate(async()=>{
      await document.fonts.ready
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      const now=()=>performance.timeOrigin+performance.now()
      const events=window.events=[]
      function observe() {
        const status=document.querySelector('[data-testid=status]').textContent
        if(events.at(-1)?.status===status) return
        const trace=JSON.parse(document.querySelector('[data-testid=trace]').textContent)
        events.push({status,time:now(),...trace})
      }
      observe()
      new MutationObserver(observe).observe(document.querySelector('#app'),{
        subtree:true,childList:true,characterData:true,
      })
      document.addEventListener('click',e=>{
        if(!e.isTrusted) return
        if(e.target.closest('[data-testid=batch]')) {
          window.started=now()
          void window.armExternalClick(window.started)
        }
        if(e.target.closest('[data-testid=pick]')) window.captured=now()
      },true)
    })
    await page.getByTestId('batch').click()
    await page.waitForFunction(()=>window.events.at(-1)?.status==='1/1')
    const sent=await submission
    const {events,started,captured}=await page.evaluate(()=>({
      events:window.events,started:window.started,captured:window.captured,
    }))
    const intended=started+waitMs
    const selected=events.find(e=>e.status.endsWith('/1'))
    const finished=events.find(e=>e.status.startsWith('1/'))
    const last=events.at(-1)
    assert.equal(events[0].status,'0/0')
    assert.ok(events.length===2 || events.length===3)
    assert.equal(last.status,'1/1')
    assert.ok(last.first<intended && intended<last.last, 'intended pick must be inside the work interval')
    assert.ok(sent>=intended && sent<last.last, 'actual CDP send must be inside the work interval')
    assert.ok(captured>=sent-2 && selected.time>=captured, 'input/observer ordering')
    assert.ok(selected.count>0 && last.count>=200 && last.attempts>=1)
    assert.ok(finished.time>=last.last-1)
    await verifyTiles('rgb(37, 121, 96)')
    assert.deepEqual(errors,[])
    const result={round,cell,started,intended,sent,captured,events,
      launchSlip:sent-intended,dispatchDelay:captured-intended,
      captureToSelection:selected.time-captured,selectionMs:selected.time-intended,
      batchMs:finished.time-started,bothMs:last.time-started,
      firstToLastComputeMs:last.last-last.first,workAtSelection:selected.count,
      evaluations:last.count,attempts:last.attempts,selectedFirst:selected.time<finished.time,
      verifiedTiles:200}
    console.log(round,cell,'selection',result.selectionMs.toFixed(1),'batch',result.batchMs.toFixed(1),
      events.map(e=>e.status).join(' -> '),'evaluations',result.evaluations)
    return result
  } finally { await page.close() }
}

try {
  for (const [index,row] of order.entries()) {
    for(const i of row) report.runs.push(await sample(cells[i],index+1))
  }
  for (const cell of cells) {
    const group=report.runs.filter(r=>r.cell===cell)
    const stats={selectionFirst:group.filter(r=>r.selectedFirst).length}
    for(const key of ['launchSlip','dispatchDelay','captureToSelection','selectionMs','batchMs','bothMs',
      'firstToLastComputeMs','workAtSelection','evaluations','attempts']) {
      const xs=group.map(r=>r[key]).sort((a,b)=>a-b)
      assert.equal(xs.length,4)
      stats[key]={median:(xs[1]+xs[2])/2,min:xs[0],max:xs[3]}
    }
    report.summary[cell]=stats
  }
  report.environment.end=new Date().toISOString()
  await writeFile(new URL('fiber.json',import.meta.url),JSON.stringify(report,null,2)+'\n')
} finally { await browser.close() }
