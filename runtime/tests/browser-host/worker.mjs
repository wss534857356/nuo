import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { startServer } from '../../scripts/serve.mjs'
import { launch } from './edge.mjs'
import { probe, inspect, center, colors, gesture, controlledInput, releaseInput } from './worker-probes.mjs'

const runtime=fileURLToPath(new URL('../../',import.meta.url))
const output=resolve(runtime,'build/unified/check-web/worker')
const twoFrames=page=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
const assertText=(page,id,text)=>page.waitForFunction(([id,s])=>
  document.querySelector('[data-testid="'+id+'"]')?.textContent===s,[id,text])

async function counter({page,id,press,fallback}) {
  await assertText(page,'count','0')
  const n=fallback?1:25
  await id('plus').evaluate((button,n)=>{ for(let i=0;i<n;i++)button.click() },n)
  await assertText(page,'count',String(n))
  await id('minus').press('Enter')
  await assertText(page,'count',String(n-1))
  await press('clear')
  await assertText(page,'count','0')
  return {burst:n}
}

async function typography({page,id,press,shot}) {
  const passage=id('passage')
  const lines=locator=>locator.locator('[data-line]').allTextContents()
  assert.equal(await passage.getAttribute('data-text-engine'),'pretext')
  assert.equal(await id('probe').getAttribute('data-text-engine'),'pretext')
  const reference=['项目进度','75% · React','19.3.1']
  assert.deepEqual(await lines(id('probe')),reference)
  const original=await passage.getAttribute('aria-label')
  const width=(await passage.boundingBox()).width
  await press('width1')
  await page.waitForFunction(w=>document.querySelector('[data-testid=passage]').getBoundingClientRect().width<w-1,width)
  await press('align2')
  await passage.locator('[data-run]').first().waitFor()
  await press('trim')
  // The phone layout can already have a larger truncation limit.
  await page.locator('[data-testid=passage][data-truncated=true][data-line-count="2"]').waitFor()
  const clipped=await lines(passage)
  assert.equal(clipped.length,2)
  assert.ok(clipped.at(-1).endsWith('…'))
  assert.equal(await passage.getAttribute('aria-label'),original)
  await press('reset')
  await page.waitForFunction(w=>Math.abs(document.querySelector('[data-testid=passage]').getBoundingClientRect().width-w)<1,width)
  await press('sample2')
  await page.waitForFunction(()=>document.querySelector('[data-testid=passage]').textContent.includes('👨‍👩‍👧‍👦'))
  const input=await controlledInput(page,id('edit'),passage)
  assert.deepEqual(await lines(id('probe')),reference)
  await shot('composition')
  const editor=id('edit')
  assert.equal(await editor.evaluate(el=>el.tagName),'TEXTAREA')
  await editor.press('End')
  await editor.press('Enter')
  await page.keyboard.insertText('下一段')
  await page.waitForFunction(text=>document.querySelector('[data-testid=passage]')?.getAttribute('aria-label')===text,
    input.committed+'\n下一段')
  assert.equal(await editor.inputValue(),input.committed+'\n下一段')
  return {engine:'pretext',reference,input}
}

async function flowboard({page,id,press,touch,shot}) {
  const g=await gesture(page,touch)
  const undo=async()=>touch?g.tap(await center(id('undo'))):press('undo')
  const edge=()=>id('edge-a-c').locator('path').getAttribute('d')
  const initial=await edge()
  const [x,y]=await center(id('card-a'))
  const moved=[x+(touch?12:62),y+42]
  const at=point=>page.waitForFunction(([x,y])=>{
    const b=document.querySelector('[data-testid=card-a]').getBoundingClientRect()
    return Math.hypot(b.x+b.width/2-x,b.y+b.height/2-y)<1.25
  },point)
  assert.equal(await page.locator('[data-testid^=edge-]').count(),3)
  {
    await g.down([x,y]); await g.move(moved)
    await at(moved)
    assert.ok(await page.evaluate(()=>window.__workerProbe.patches>0),'no retained worker drag patch')
    assert.notEqual(await edge(),initial,'incident path failed to track live preview')
    await g.up()
    await page.waitForFunction(()=>!document.querySelector('[data-testid=undo]').disabled)
    await at(moved)
    await undo(); await at([x,y])
    assert.equal(await edge(),initial)
    await g.down(await center(id('port-c-r')))
    await g.move(await center(id('card-e')))
    await id('preview').waitFor()
    await page.waitForFunction(()=>document.querySelector('[data-testid=hint]').textContent.includes('测试反馈'))
    await shot('connector-preview')
    await g.up()
    await id('edge-c-e').waitFor()
    await id('preview').waitFor({state:'detached'})
    assert.equal(await page.locator('[data-testid^=edge-]').count(),4)
    await undo()
    await id('edge-c-e').waitFor({state:'detached'})
    await g.down([x,y]); await g.move(moved); await at(moved)
    await g.cancel(); await at([x,y])
    assert.equal(await edge(),initial)
    assert.equal(await page.evaluate(()=>window.__workerProbe.undo.filter(e=>e.type==='click'&&!e.disabled).length),2)
  }
  return {drag:touch?'touch':'mouse',livePreview:true,cancelled:true,connected:true,undo:true}
}

async function whiteboard({page,id,press,touch,shot}) {
  const main=id('main-board'), side=id('side-board')
  const mint=[164,218,196,255], orange=[255,181,100,255]
  const canvas=board=>board.locator('canvas')
  const at=(board,x)=>board.locator('[data-node="9"][data-x="'+x+'"]').waitFor()
  const xy=async (board,x)=>{
    const b=await canvas(board).boundingBox()
    return [b.x+x*b.width/80,b.y+15*b.height/40]
  }
  const tap=async (board,x)=>{
    const pos=await xy(board,x)
    if(touch)await page.touchscreen.tap(...pos)
    else await page.mouse.click(...pos)
  }
  const pixelPair=async (board,first,second)=>{
    await twoFrames(page)
    const result=await colors(canvas(board))
    assert.deepEqual(result[0],first)
    if(second)assert.deepEqual(result[1],second)
    return result
  }
  await at(main,10)
  await pixelPair(main,orange)
  const action=main.getByRole('button',{name:'移动橙色方块'})
  const prior=await main.getAttribute('data-revision')
  await id('title').fill('跨线程草图')
  await page.mouse.move(...await xy(main,5))
  await page.mouse.down()
  await page.mouse.move(...await xy(main,15))
  await page.mouse.up()
  // A later successful click is the barrier for the no-op above.
  await tap(main,15); await at(main,60)
  assert.ok(Number(await main.getAttribute('data-revision'))>Number(prior))
  await pixelPair(main,mint,orange)
  await tap(main,15)
  await action.focus()
  await action.press('Space')
  await at(main,10)
  assert.ok(await action.evaluate(el=>document.activeElement===el))
  await action.evaluate(el=>el.click()); await at(main,60)
  await press('reset'); await at(main,10)
  await press('toggle'); await at(side,10)
  assert.notEqual(await main.getAttribute('data-view'),await side.getAttribute('data-view'))
  await tap(side,15); await at(side,60)
  await pixelPair(main,orange)
  await pixelPair(side,mint,orange)
  await shot('two-views')
  await press('toggle'); await side.waitFor({state:'detached'})
  const oldWidth=await canvas(main).evaluate(c=>c.width)
  await page.setViewportSize(touch?{width:344,height:716}:{width:866,height:642})
  await page.waitForFunction(before=>{
    const c=document.querySelector('[data-testid=main-board] canvas')
    return c && c.width!==before && Math.abs(c.width-c.getBoundingClientRect().width*devicePixelRatio)<=1.1
  },oldWidth)
  await pixelPair(main,orange)
  await tap(main,15);await at(main,60)
  const pixels=await pixelPair(main,mint,orange)
  assert.equal(await id('title').inputValue(),'跨线程草图')
  return {pixels,keyboard:true,semanticPress:true,independentViews:true,resize:true}
}

async function pomodoro({page,id,press,ready,shot}) {
  const meta=JSON.parse(await readFile(resolve(runtime,'../example/react/pomodoro/app.json'),'utf8'))
  const key=meta.webStorageKey
  assert.ok(key)
  const waitSaved=async values=>{
    await page.waitForFunction(([key,expected])=>{
      const state=JSON.parse(localStorage.getItem(key)||'null')
      return state && Object.entries(expected).every(([k,v])=>state[k]===v)
    },[key,values])
    return page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key)
  }
  await assertText(page,'digits','25:00')
  await id('mascot').locator('canvas').waitFor()
  await press('settings')
  const focus=id('minutes-focus')
  await focus.waitFor()
  await focus.fill('0')
  await page.waitForFunction(()=>document.querySelector('[data-testid=save-settings]').disabled)
  await focus.fill('1')
  await press('save-settings')
  await assertText(page,'digits','01:00')
  const task='整理草图'
  await id('task').fill(task)
  await waitSaved({task})
  await press('primary')
  const running=await waitSaved({status:'running'})
  await page.waitForFunction(()=>window.__workerProbe.tones.length>=4)
  const tones=await page.evaluate(()=>window.__workerProbe.tones)
  assert.equal(tones.length,4)
  assert.ok(tones[0]>45 && tones[0]<62,'unexpected WebAudio alarm deadline')
  assert.ok(Math.abs(running.deadline-Date.now()-60000)<10000)
  await press('primary')
  const paused=await waitSaved({status:'paused'})
  await press('mute')
  await waitSaved({status:'paused',muted:true})
  await page.reload()
  await ready()
  assert.equal(await id('task').inputValue(),task)
  await assertText(page,'primary','继续')
  assert.equal((await waitSaved({status:'paused'})).remainingMs,paused.remainingMs)
  await press('primary')
  const {deadline}=await waitSaved({status:'running',muted:true})
  assert.ok(deadline>Date.now())
  assert.deepEqual(await page.evaluate(()=>window.__workerProbe.tones),[])
  // Restore a nearly due timer from the private browser context. Neither
  // realm's clock is patched; the next real deadline tick completes the phase.
  await page.evaluate(key=>{
    const state=JSON.parse(localStorage.getItem(key))
    state.deadline=Date.now()+1500
    localStorage.setItem(key,JSON.stringify(state))
  },key)
  await page.reload()
  await ready()
  await assertText(page,'digits','00:00')
  await id('ack').waitFor()
  const done=await waitSaved({status:'finished',completed:1,focusMs:60000})
  assert.deepEqual(await page.evaluate(()=>window.__workerProbe.tones),[])
  await shot('finished')
  return {tones,task:done.task,completed:done.completed,pausedRestored:true,muted:true}
}

const apps={counter,typography,flowboard,whiteboard,pomodoro}
const args=process.argv.slice(2)
const selected=args.filter(name=>!name.startsWith('--'))
const targets=selected.length?selected:Object.keys(apps)
const filters=args.filter(name=>name.startsWith('--')).map(name=>name.slice(2))
for(const mode of filters)assert.ok(['http','offline','fallback'].includes(mode),'unknown mode: '+mode)
await mkdir(output,{recursive:true})
const browser=await launch()
const report={browser:browser.version(),checks:[]}
const failures=[]
try {
  for (const app of targets) {
    assert.ok(Object.hasOwn(apps,app),'Unknown app: '+app)
    const {url,server}=await startServer(0,app)
    try {
      const modes=app==='counter'?['http','offline','fallback']:['http','offline']
      for(const mode of modes) {
        if(filters.length && !filters.includes(mode))continue
        const offline=mode==='offline', touch=offline, fallback=mode==='fallback'
        const viewport=touch?{width:390,height:844}:{width:1140,height:740}
        const page=await browser.newPage({viewport,deviceScaleFactor:touch?2:1,isMobile:touch,hasTouch:touch,offline})
        const errors=[], requests=[], shots=[]
        const id=name=>page.getByTestId(name)
        const press=name=>touch?id(name).tap():id(name).click()
        const shot=async state=>{
          const file=app+'-'+mode+'-'+state+'.png'
          await page.screenshot({path:resolve(output,file),fullPage:true,scale:'css'})
          shots.push(file)
        }
        const ready=async()=>{
          await page.waitForFunction(()=>document.querySelector('#app')?.dataset.ready==='true' ||
            document.querySelector('#failure')?.hidden===false)
          assert.equal(await page.locator('#failure').isVisible(),false,await page.locator('#failure').textContent())
          await page.locator('#app[data-ready=true][data-render='+(fallback?'main':'worker')+']').waitFor()
          if(app==='whiteboard'||app==='pomodoro')
            await page.locator('[data-kind="scene"] canvas').first().waitFor()
          await page.evaluate(async()=>{await document.fonts.ready; await Promise.all([...document.images].map(img=>img.decode()))})
        }
        page.setDefaultTimeout(15000)
        page.on('pageerror',e=>errors.push(e.message))
        page.on('console',entry=>{if(entry.type()==='error')errors.push(entry.text().slice(0,300))})
        page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())})
        await page.addInitScript(probe,{fallback,audio:app==='pomodoro'})
        try {
          const address=new URL(offline?pathToFileURL(resolve(runtime,'dist',app,'index.html')):url)
          address.searchParams.set('render','worker')
          await page.goto(address.href)
          await ready()
          const boot=await inspect(page,{app,offline,fallback})
          const evidence=await apps[app]({page,id,press,ready,shot,touch,fallback})
          const after=await inspect(page,{app,offline,fallback})
          if(!fallback && app!=='pomodoro')assert.ok(after.sent>boot.sent && after.received>boot.received,'no worker interaction')
          assert.ok(requests.every(entry=>!offline && new URL(entry).origin===new URL(url).origin),'unexpected network request')
          assert.deepEqual(errors,[])
          report.checks.push({app,mode,viewport,boot,after,requests:requests.length,shots,...evidence})
          console.log('PASS',app,mode)
        } catch(error) {
          await shot('failure').catch(()=>{})
          console.error('FAIL',app,mode,error.message,errors,await page.evaluate(()=>window.__workerProbe).catch(()=>null))
          failures.push(error)
        } finally {
          await releaseInput(page).catch(()=>{})
          await page.close()
        }
      }
    } finally { await new Promise(ok=>server.close(ok)) }
  }
  if(failures.length)throw new AggregateError(failures,'Worker acceptance failed')
  assert.ok(report.checks.length,'no test case matched the requested apps and modes')
  await writeFile(resolve(output,'verification.json'),JSON.stringify(report,null,2)+'\n')
  console.log('Verified',report.checks.length,'worker/fallback scenarios in Edge',report.browser)
} finally { await browser.close() }
