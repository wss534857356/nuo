import assert from 'node:assert/strict'
import { launch } from './edge.mjs'
import { startServer } from '../../scripts/serve.mjs'

// Deliver ordinary JSX controls and a SceneView on the same UI worker.
// An explicit revision on-screen lets the test hold an ACK across commits.
function fixture(){
  const {React,components:{Window,Text,Button,SceneView,Rect},start}=globalThis.Nuo
  const h=React.createElement
  function App(){
    const [n,set]=React.useState(0)
    const change=()=>set(n=>n+1)
    return h(Window,{title:'Worker'},
      h(Button,{testId:'plus',onPress:change},'Next'),
      h(Text,{testId:'value'},n),
      h(SceneView,{testId:'scene',width:256,height:80,viewBox:[0,0,256,80]},
        h(Rect,{id:1,x:0,y:0,width:256,height:80,fill:'#ffffff'}),
        h(Rect,{id:2,x:n*5,y:10,width:20,height:20,fill:'#ff5500',label:'item '+n,onPress:change})))
  }
  start(App,{id:'ack',title:'Worker test',width:400,height:300,minWidth:1,minHeight:1})
}

const {url,server}=await startServer(0,'counter')
const browser=await launch()

async function startupBoundary(failBeforeApp) {
  const page=await browser.newPage()
  page.setDefaultTimeout(15000)
  const context=page.context()
  let coreLoads=0,appLoads=0
  await context.route('**/scene.wasm',route=>{
    coreLoads++
    if(failBeforeApp && coreLoads===1)return route.fulfill({status:503,body:''})
    return route.continue()
  })
  await context.route('**/app.js',route=>{
    appLoads++
    if(failBeforeApp)return route.continue()
    return route.fulfill({contentType:'text/javascript',body:"throw Error('Injected app startup error')"})
  })
  try{
    await page.goto(url+'worker.html')
    const root=page.locator('#app')
    if(failBeforeApp){
      await page.locator('#app[data-ready=true][data-render=main]').waitFor()
      assert.match(await root.getAttribute('data-worker-fallback'),/503/)
      await page.getByTestId('plus').click()
      await page.getByTestId('count').getByText('1',{exact:true}).waitFor()
      assert.equal(coreLoads,2)
    }else{
      await page.locator('#failure:visible').waitFor()
      assert.equal(await root.getAttribute('data-worker-fallback'),null)
      assert.equal(await page.evaluate(()=>typeof globalThis.Nuo),'undefined')
      assert.equal(coreLoads,1)
    }
    assert.equal(appLoads,1,'App bundle must execute in only one realm')
  }finally{await page.close()}
}

try{
  await startupBoundary(true)
  await startupBoundary(false)
  console.log('Worker passed pre-mount fallback and no duplicate application evaluation after startup')
  const page=await browser.newPage()
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const context=page.context()
  let downloads=0
  await context.route('**/app.js',route=>route.fulfill({contentType:'text/javascript',body:'('+fixture+')()'}))
  await context.route('**/canvaskit.wasm',route=>++downloads===1?route.fulfill({status:503,body:''}):route.continue())
  await page.addInitScript(()=>{
    window.probe={images:[],acks:[],hold:false,drop:false}
    const post=Worker.prototype.postMessage
    Worker.prototype.postMessage=function(message,...args){
      const state=window.probe
      if(message.type==='boot'){
        const receive=this.onmessage
        this.onmessage=({data})=>{
          if(data.type==='bitmap'){
            if(state.drop){data.expires=0;state.drop=false}
            state.images.push(data.image.bitmap)
          }
          receive.call(this,{data})
        }
      }
      if(message.type==='ack'){
        state.acks.push(message)
        if(state.hold) {
          state.hold=false
          state.resume=()=>post.call(this,message,...args)
          return
        }
      }
      return post.call(this,message,...args)
    }
    const draw=CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage=function(image,...args){
      if(image instanceof ImageBitmap && window.probe.reject){
        window.probe.reject=false
        throw Error('Injected presentation failure')
      }
      return draw.call(this,image,...args)
    }
  })
  await page.goto(url+'worker.html')
  const board=page.getByTestId('scene')
  const retry=board.locator('.ui-retry button')
  const action=n=>board.locator('[data-node="2"][data-x="'+5*n+'"]')
  const click=()=>page.getByTestId('plus').click()
  const frame=()=>board.evaluate(el=>{
    const canvas=el.querySelector('canvas')
    return [el.dataset.session,el.dataset.revision,canvas?.toDataURL(),el.querySelector('button[data-node]')?.ariaLabel]
  })
  await retry.waitFor()
  assert.equal(await board.locator('canvas').count(),0)
  await retry.click()
  await action(0).waitFor()
  assert.equal(downloads,2)
  assert.equal(await page.locator('#app').getAttribute('data-render'),'worker')

  await page.evaluate(()=>window.probe.hold=true)
  await click()
  await page.waitForFunction(()=>!!window.probe.resume)
  await action(1).waitFor()
  await page.getByTestId('plus').evaluate(el=>{for(let i=0;i<19;i++)el.click()})
  await page.waitForFunction(()=>document.querySelector('[data-testid=value]').textContent==='20')
  assert.equal(await page.evaluate(()=>window.probe.images.length),2)
  await page.evaluate(()=>window.probe.resume())
  await action(20).waitFor()
  assert.equal(await board.getAttribute('data-packet-kind'),'6')
  assert.equal(await board.getAttribute('data-packet-bytes'),'72')
  assert.equal(await page.evaluate(()=>window.probe.images.length),3)
  console.log('Worker passed lazy load retry and 19 queued commits coalesced to one mutation')

  for(const [index,fault] of ['reject','drop'].entries()){
    const before=await frame()
    await page.evaluate(name=>{window.probe[name]=true},fault)
    await click()
    await retry.waitFor({timeout:4000}).catch(async e=>{
      console.warn(fault,await page.evaluate(()=>({
        acks:window.probe.acks,drop:window.probe.drop,reject:window.probe.reject,
        revision:document.querySelector('[data-kind=scene]')?.dataset.revision,
        images:window.probe.images.length,value:document.querySelector('[data-testid=value]')?.textContent
      })))
      throw e
    })
    assert.deepEqual(await frame(),before,'rejected pixels or stamp leaked')
    assert.ok(await page.evaluate(()=>window.probe.acks.at(-1).error))
    await retry.click()
    await action(21+index).waitFor()
    await retry.waitFor({state:'detached'})
    assert.notEqual((await frame())[0],before[0])
  }
  await action(22).evaluate(el=>el.click())
  await action(23).waitFor()
  assert.equal(await page.evaluate(()=>window.probe.images.every(bitmap=>bitmap.width===0)),true)
  await page.evaluate(()=>dispatchEvent(new PageTransitionEvent('pagehide',{persisted:false})))
  assert.equal(await board.count(),0)
  assert.deepEqual(errors,[])
  await page.close()
  console.log('Worker passed failed presentation, expired delivery, retry, input, bitmap close and teardown')
}finally{
  await browser.close()
  await new Promise(ok=>server.close(ok))
}
