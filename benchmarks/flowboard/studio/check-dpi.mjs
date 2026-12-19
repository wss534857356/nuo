import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdir,writeFile} from 'node:fs/promises'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {PNG}=createRequire(import.meta.url)('../../../runtime/node_modules/playwright-core/lib/utilsBundle.js')
const url=new URL('../../../runtime/nuo-renderer/studio/build/index.html',import.meta.url)
const browser=await launch()
const errors=[],results=[]
const viewport={width:1280,height:820}
await mkdir('build',{recursive:true})
const compare=process.argv.includes('--compare')
async function check(mode,dpr,old=false){
  const page=await browser.newPage({viewport,deviceScaleFactor:dpr,offline:true})
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  const path=old?new URL('build/pre-dpi.html',import.meta.url):url
  const tag=(old?'old-':'')+mode+'-'+dpr
  const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
  const read=()=>page.evaluate(()=>studio.inspect())
  try{
    await page.goto(path.href+'?tab=doc&temporary&mode='+mode)
    await page.waitForFunction(()=>window.studio?.ready||window.studio?.error,null,{timeout:12000})
    assert.deepEqual(await page.evaluate(()=>[studio.backend,studio.error]),[mode,undefined])
    await settle()
    const surface=async()=>{
      const {resources:r}=await read()
      const box=await page.locator('canvas').boundingBox()
      return {width:r.width,height:r.height,css:[box.width,box.height]}
    }
    const size=await surface()
    const state=await read()
    console.log(tag,size)
    if(!old)assert.deepEqual([size.width,size.height],[1140*dpr,740*dpr])
    const shot=await page.screenshot({clip:{x:370,y:254,width:540,height:112},path:'build/text-'+tag+'.png'})
    const image=PNG.sync.read(shot)
    // Profile the first unformatted text run, excluding marks and whitespace
    // from the rest of the document. The ratio only compares matched scales.
    let soft=0,ink=0
    for(let y=Math.floor(68*dpr);y<Math.floor(96*dpr);y++)for(let x=6*dpr|0;x<408*dpr;x++){
      const red=image.data[(y*image.width+x)*4]
      const coverage=(255-red)/(255-49)
      if(coverage>.15){ink++;if(coverage<.85)soft++}
    }
    assert.ok(ink>300)
    const result={tag,size,ink,intermediateFraction:+(soft/ink).toFixed(4)}
    results.push(result)
    if(old)return
    if(compare)assert.ok(result.intermediateFraction<results.find(r=>r.tag==='old-webgpu-'+dpr).intermediateFraction)
    const {x,y}=state.page.blocks[1]
    await page.mouse.move(x+70,y+40)
    await page.mouse.down()
    await page.mouse.move(x+138,y+40,{steps:4})
    await page.mouse.up()
    await settle()
    assert.equal((await read()).page.selection,'这次去东')
    const resize=async (width,height)=>{
      await page.setViewportSize({width,height})
      await page.waitForFunction(()=>{
        const s=studio.inspect().resources,c=document.querySelector('canvas').getBoundingClientRect()
        return Math.abs(c.width*devicePixelRatio-s.width)<=1&&Math.abs(c.height*devicePixelRatio-s.height)<=1
      },null,{timeout:3000})
      await settle()
      assert.equal((await read()).page.selection,'这次去东')
      assert.deepEqual(await page.evaluate(()=>[studio.backend,studio.error]),[mode,undefined])
      return surface()
    }
    result.reduced=await resize(1013,680)
    const bounds=await page.locator('canvas').boundingBox()
    const small=PNG.sync.read(await page.screenshot({clip:{
      x:bounds.x+304*bounds.width/1140,y:bounds.y+222*bounds.height/740,
      width:192*bounds.width/1140,height:44*bounds.height/740
    }}))
    let dark=0
    for(let i=0;i<small.data.length;i+=4)if(small.data[i]<70&&small.data[i+1]>25&&small.data[i+1]<140)dark++
    assert.ok(dark>200*dpr*dpr,tag+' lost title during resize')
    const input=page.locator('textarea')
    await page.keyboard.insertText('春天去东')
    await settle()
    assert.ok((await read()).page.blocks[1].text.startsWith('春天去东'))
    assert.ok(await input.evaluate(n=>n===document.activeElement))
    await page.setViewportSize(viewport)
    await page.waitForFunction(d=>studio.inspect().resources.width===1140*d,dpr)
    await settle()
    assert.ok((await read()).page.blocks[1].text.startsWith('春天去东'))
    await page.mouse.click(511,72)
    await settle()
    assert.equal((await read()).page.total,10000)
    await page.mouse.click(284,72)
    await settle()
    assert.equal((await read()).page.cards,200)
    await page.mouse.move(640,416)
    await page.mouse.wheel(0,-2000)
    await settle()
    await page.waitForFunction(()=>studio.inspect().page.scale>2,null,{timeout:4000})
    assert.deepEqual(errors,[])
    await page.screenshot({path:'build/zoom-'+tag+'.png'})
    assert.deepEqual(await page.evaluate(()=>[studio.backend,studio.error]),[mode,undefined])
  }finally{await page.close()}
}
try{
  for(const d of [1,1.25,1.5,2,3]){
    if(compare)await check('webgpu',d,true)
    for(const mode of ['webgpu','webgl2'])await check(mode,d)
  }
  console.table(results.map(({tag,intermediateFraction})=>({tag,intermediateFraction})))
  await writeFile('build/dpi-checks.json',JSON.stringify({browser:browser.version(),results},null,2)+'\n')
}finally{await browser.close()}
