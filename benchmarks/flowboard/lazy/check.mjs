import assert from 'node:assert/strict'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright-core'
import {dir,start,candidate,sha256} from './server.mjs'

// Functional checks are deliberately outside the timed comparison.
// The mount/unmount fixture uses the regular application API and production host.
const fixture=String.raw`
  const {React:R,components:C,start}=Paper
  const h=R.createElement
  function Example(){
    const [count,setCount]=R.useState(0)
    const [clicks,increase]=R.useReducer(n=>n+1,0)
    return h(C.Window,{title:'Canvas lifecycle'},
      h(C.Column,{width:500,height:560},
        ...[0,1,2].map(i=>h(C.Button,{key:i,testId:'show'+i,width:150,height:40,
          onPress:()=>setCount(i)},'Views '+i)),
        h(C.Text,{testId:'clicks'},String(clicks)),
        ...Array.from({length:count},(_,i)=>h(C.SceneView,{
            key:'v'+i,testId:'scene'+i,width:320,height:160,viewBox:[0,0,80,40]},
          h(C.Rect,{id:9,x:10,y:10,width:20,height:20,fill:'#ffb564',label:'Action',onPress:increase})))
      )
    )
  }
  start(Example,{api:1,id:'probe',title:'Canvas lifecycle',width:900,height:650,minWidth:320,minHeight:320})
`
const browser=await chromium.launch({headless:true,args:['--mute-audio'],...(process.env.PAPER_BROWSER?
  {executablePath:process.env.PAPER_BROWSER}:{channel:'msedge'})})
const {server,base,files}=await start(['whiteboard','pomodoro']).catch(async error=>{await browser.close();throw error})
const checks=[]
const wait=page=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
const kitFiles=['canvaskit.js','canvaskit.wasm']
const loaded=page=>page.evaluate(()=>typeof window.CanvasKitInit==='function')
const out=join(dir,'../build/lazy-candidate/results')
async function check(label,target,offline,exercise){
  const page=await browser.newPage({viewport:{width:1140,height:740},deviceScaleFactor:1,offline})
  const http=[],errors=[]
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))http.push(r.url())})
  const count=f=>http.filter(url=>url.endsWith('/'+f)).length
  const id=name=>page.getByTestId(name)
  const canvas=idName=>id(idName).locator('canvas')
  async function open(){
    const url=offline?pathToFileURL(join(candidate(target==='lazy'?'flowboard':target),'index.html')).href:base+target+'/'
    await page.goto(url)
    await page.waitForSelector('#app[data-ready=true]')
    await wait(page)
  }
  try{
    const result=await exercise({page,id,canvas,count,open})
    if(offline)assert.deepEqual(http,[])
    else {
      assert.ok(http.every(url=>url.startsWith(base+target+'/')))
      assert.equal(count('scene.wasm'),1)
    }
    assert.equal(await page.locator('#failure').isVisible(),false)
    assert.deepEqual(errors,[])
    checks.push({label,target,offline,httpRequests:http.length,glue:count(kitFiles[0]),wasm:count(kitFiles[1]),...result})
    console.log(label,'passed')
  }finally{await page.close()}
}

async function probe(page,open){
  await page.route('**/app.js',route=>route.fulfill({contentType:'text/javascript',body:fixture}))
  await open()
  assert.equal(await loaded(page),false)
  assert.equal(await page.locator('canvas').count(),0)
}
try{
  await mkdir(out,{recursive:true})
  await check('No evaluation in standalone flowboard','lazy',true,async({page,open,id})=>{
    await open()
    await id('card-c').waitFor()
    assert.equal(await loaded(page),false)
    assert.equal(await page.locator('canvas').count(),0)
  })
  for(const offline of [false,true])for(const target of ['whiteboard','pomodoro']){
    await check(target+' '+(offline?'standalone':'hosted'),target,offline,async({page,id,canvas,open,count})=>{
      await open()
      if(target==='whiteboard'){
        const main=id('main-board')
        await canvas('main-board').waitFor()
        const box=await canvas('main-board').boundingBox()
        await page.mouse.click(box.x+box.width*15/80,box.y+box.height*15/40)
        await main.locator('[data-node="9"][data-x="60"]').waitFor()
        await id('toggle').click()
        await canvas('side-board').waitFor()
        await id('reset').click()
        await main.locator('[data-node="9"][data-x="10"]').waitFor()
      }else{
        await canvas('mascot').waitFor()
        const image=()=>canvas('mascot').evaluate(c=>c.toDataURL())
        const first=await image()
        assert.equal(await canvas('mascot').evaluate(c=>c.width),40)
        await id('short').click()
        await page.waitForFunction(old=>document.querySelector('canvas').toDataURL()!==old,first)
        assert.equal(await id('digits').textContent(),'05:00')
      }
      assert.ok(await loaded(page))
      for(const file of kitFiles)assert.equal(count(file),offline?0:1)
      return {surfaces:await page.locator('canvas').count()}
    })
  }
  for(const file of kitFiles)await check('retry HTTP 503 '+file,'lazy',false,async({page,id,open,count,canvas})=>{
    let fail=true
    await page.route('**/'+file,route=>{
      if(!fail)return route.continue()
      fail=false
      return route.fulfill({status:503,body:'fault injected'})
    })
    await probe(page,open)
    await id('show1').click()
    const retry=id('scene0').locator('.ui-retry button')
    await retry.waitFor()
    assert.equal(await canvas('scene0').count(),0)
    assert.equal(await id('scene0').getAttribute('data-revision'),null)
    assert.equal(await page.locator('#failure').isVisible(),false)
    await retry.click()
    await canvas('scene0').waitFor()
    await id('scene0').getByRole('button',{name:'Action'}).click()
    assert.equal(await id('clicks').textContent(),'1')
    assert.equal(count(file),2)
    assert.equal(await retry.count(),0)
  })
  for(const keepOne of [false,true]){
    await check(keepOne?'shared load survives one unmount':'all unmount during load, then remount','lazy',false,
      async({page,open,id,canvas,count})=>{
        const resume=Promise.withResolvers()
        let requests=0
        await page.route('**/canvaskit.wasm',async route=>{
          if(++requests===1)await resume.promise
          await route.continue().catch(()=>{}) // the last view may have cancelled the request
        })
        await probe(page,open)
        for(const file of kitFiles)assert.equal(count(file),0)
        const started=page.waitForRequest('**/canvaskit.wasm')
        await id('show2').click()
        try{
          await id('scene1').locator('progress').waitFor()
          await started
          assert.equal(count('canvaskit.wasm'),1)
          assert.equal(await page.locator('canvas').count(),0)
          await id(keepOne?'show1':'show0').click()
          await id('scene1').waitFor({state:'detached'})
        }finally{resume.resolve()}
        if(!keepOne){
          await wait(page)
          assert.equal(await page.locator('canvas').count(),0)
          assert.equal(await page.locator('.ui-retry').count(),0)
          await id('show1').click()
        }
        await canvas('scene0').waitFor()
        assert.equal(count('canvaskit.wasm'),keepOne?1:2)
        await id('show2').click()
        await canvas('scene1').waitFor()
        await id('scene1').getByRole('button',{name:'Action'}).click()
        assert.equal(await id('clicks').textContent(),'1')
        await id('show0').click()
        await wait(page)
        assert.equal(await page.locator('canvas').count(),0)
        assert.equal(count('canvaskit.wasm'),keepOne?1:2)
      })
  }
  const hostSha256=files.lazy['host.js'].sha256
  const screenshots={}
  for(const mode of ['eager','lazy']){
    try{screenshots[mode]=sha256(await readFile(join(out,mode+'.png')))}
    catch(e){if(e.code!=='ENOENT')throw e}
  }
  if(screenshots.eager&&screenshots.lazy)assert.equal(screenshots.lazy,screenshots.eager)
  await writeFile(join(out,'checks.json'),JSON.stringify({browser:browser.version(),hostSha256,checks,screenshots},null,2)+'\n')
}finally{await browser.close();server.close()}
