// Pixel comparison only. A platform screenshot is not a performance measurement.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import {resolve,sep} from 'node:path'

const root=fileURLToPath(new URL('../../../',import.meta.url))
const requireRuntime=createRequire(resolve(root,'runtime/package.json'))
const {chromium}=requireRuntime('playwright-core')
const out=resolve(root,'benchmarks/materials/build/comparison')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({
  ...(process.env.NUO_BROWSER ? {executablePath:process.env.NUO_BROWSER} : {channel:'msedge'}),
  headless:true
})
const digest=b=>createHash('sha256').update(b).digest('hex')
const sources={}, images={},errors=[]
const wait=p=>p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
const write=async (kind,mode,bytes)=>{
  const name=kind+'-'+mode
  images[name]=bytes.toString('base64')
  await writeFile(resolve(out,name+'.png'),bytes)
}
async function nuo() {
  const p=await browser.newPage({viewport:{width:1070,height:761},deviceScaleFactor:1,offline:true})
  p.on('pageerror',e=>errors.push(e.message))
  const dir=resolve(root,'runtime/dist/materials')
  await p.goto(pathToFileURL(resolve(dir,'index.html')).href)
  const art=p.getByTestId('art')
  await art.locator('canvas').waitFor()
  await p.addStyleTag({content:'* {backdrop-filter:none!important; -webkit-backdrop-filter:none!important; filter:none!important}'})
  sources.nuo={backend:'CanvasKit SW',app:digest(await readFile(resolve(dir,'web/app.js'))),
    engine:digest(await readFile(resolve(dir,'web/canvaskit.wasm')))}
  for(const [mode,button] of [['blur'],['tint','mode2'],['plain','mode3']]) {
    if(button){
      const stamp=await art.getAttribute('data-revision')
      await p.getByTestId(button).click()
      await p.waitForFunction(s=>document.querySelector('[data-testid=art]').dataset.revision!==s,stamp)
    }
    await wait(p)
    // Compare the unclipped framebuffer, omitting the outer HTML shell.
    const data=await art.locator('canvas').evaluate(c=>c.toDataURL().split(',')[1])
    await write('nuo',mode,Buffer.from(data,'base64'))
  }
  await p.close()
}
async function flutter(variant) {
  const dir=resolve(root,'benchmarks/materials/build/flutter-'+variant)
  const context=await browser.newContext({viewport:{width:640,height:400},deviceScaleFactor:1})
  const origin='https://nuo-render.test'
  const loaded=new Set()
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url())
    const file=resolve(dir,url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1)))
    if(url.origin!==origin || !file.startsWith(dir+sep)){
      errors.push('Unexpected resource '+url.href)
      return route.abort()
    }
    loaded.add(url.pathname)
    try {await route.fulfill({path:file})}
    catch(e) {errors.push(e.message);await route.abort()}
  })
  try {
    for(const mode of ['blur','tint','plain']) {
      const p=await context.newPage()
      p.on('pageerror',e=>errors.push(e.message))
      p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,250))})
      await p.goto(origin+'/?mode='+mode)
      await p.waitForFunction(()=>globalThis.materialsReady===true,null,{timeout:45000})
      await wait(p)
      const engine=await p.evaluate(()=>({
        skwasm:!!window._flutter_skwasmInstance?.wasmExports,
        canvaskit:!!window.flutterCanvasKit,
      }))
      assert.deepEqual(engine,{skwasm:variant==='sw',canvaskit:variant==='ck'})
      // The first post-frame callback may precede the compositor presentation.
      await p.waitForFunction(()=>document.querySelector('flutter-view')!==null)
      await wait(p)
      await write(variant,mode,await p.screenshot())
      await p.close()
    }
    const wasm=Array.from(loaded).find(path=>variant==='sw'?/\/skwasm[\w-]*\.wasm$/.test(path):path.endsWith('/canvaskit.wasm'))
    assert(wasm,'Expected '+variant+' engine')
    const app=variant==='sw'?'/main.dart.wasm':'/main.dart.js'
    assert(loaded.has(app))
    sources[variant]={backend:variant==='sw'?'Flutter Skwasm':'Flutter CanvasKit',
      app:digest(await readFile(resolve(dir,app.slice(1)))),engine:digest(await readFile(resolve(dir,wasm.slice(1))))}
  } finally {await context.close()}
}

try {
  await nuo()
  await flutter('ck')
  await flutter('sw')
  assert.deepEqual(errors,[])
  const page=await browser.newPage()
  const measures=await page.evaluate(async images=>{
    const frames={}
    for(const [key,image] of Object.entries(images)){
      const bitmap=new Image()
      bitmap.src='data:image/png;base64,'+image
      await bitmap.decode()
      if(bitmap.naturalWidth!==640 || bitmap.naturalHeight!==400) throw Error('Wrong image dimensions')
      const c=new OffscreenCanvas(640,400).getContext('2d')
      c.drawImage(bitmap,0,0)
      frames[key]=c.getImageData(0,0,640,400).data
    }
    function diff(a,b) {
      const first=frames[a],second=frames[b]
      let changed=0, outside=0, sum=0, max=0, over8=0
      for(let i=0;i<first.length;i+=4) {
        const x=(i/4)%640,y=Math.floor(i/2560)
        let peak=0
        for(let k=0;k<3;k++) {
          const d=Math.abs(first[i+k]-second[i+k])
          peak=Math.max(peak,d);sum+=d
        }
        max=Math.max(max,peak)
        if(peak) {
          changed++
          if(x<162||x>=478||y<138||y>=262)outside++
          if(peak>8) over8++
        }
      }
      return {changed,outside,over8,max,meanRGB:Number((sum/(640*400*3)).toFixed(4))}
    }
    const results={}
    for(const name of ['nuo','ck','sw']){
      const fg=(175*640+255)*4
      results[name]={
        foreground:Array.from(frames[name+'-blur'].slice(fg,fg+4)),
        blurVsTint:diff(name+'-blur',name+'-tint'),
        plainVsNuo:diff(name+'-plain','nuo-plain'),
        blurVsNuo:diff(name+'-blur','nuo-blur'),
      }
    }
    results.betweenFlutter=diff('ck-blur','sw-blur')
    return results
  },images)
  console.log(JSON.stringify(measures,null,2))
  for(const key of ['nuo','ck','sw']){
    const m=measures[key]
    assert.deepEqual(m.foreground,[255,255,255,255])
    assert(m.blurVsTint.changed>10000 && m.blurVsTint.outside===0)
    assert(m.plainVsNuo.meanRGB<1,'Source images differ')
  }
  await writeFile(resolve(out,'results.json'),JSON.stringify({
    browser:browser.version(),flutter:'3.50.3',viewport:[640,400],sources,measures
  },null,2)+'\n')
} catch(e) {
  console.error(errors.slice(0,6))
  throw e
} finally {await browser.close()}
