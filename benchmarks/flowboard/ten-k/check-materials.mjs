import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {readFile,writeFile} from 'node:fs/promises'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'

const {PNG}=createRequire(import.meta.url)('../../../runtime/node_modules/playwright-core/lib/utilsBundle.js')
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const html=new URL('build/materials.html',import.meta.url)
const W=1140,H=740
const whole=[0,0,W,H],inside=[300,290,580,442],bridge=[657,335,675,387]
function delta(a,b,[x1,y1,x2,y2]=whole){
  let diff=0
  for(let y=y1;y<y2;y++)for(let x=x1;x<x2;x++){
    const i=4*(y*W+x)
    for(let j=0;j<3;j++)diff+=Math.abs(a[i+j]-b[i+j])
  }
  return +(diff/((x2-x1)*(y2-y1)*3)).toFixed(4)
}
function detail(data){
  let sum=0
  for(let y=308;y<460;y++)for(let x=315;x<558;x++){
    const index=4*(y*W+x)
    sum+=Math.abs(data[index+1]-data[index+5])+Math.abs(data[index+1]-data[index+4*W+1])
  }
  return +(sum/(152*243*2)).toFixed(3)
}

const browser=await launch(),reference={}
const report={browser:browser.version(),html:createHash('sha256').update(await readFile(html)).digest('hex'),checks:[]}
try{
  const page=await browser.newPage({viewport:{width:1640,height:974},offline:true,deviceScaleFactor:1})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
  const wait=async backend=>{
    await page.waitForFunction(name=>window.materialLab?.error||
      (window.materialLab?.ready&&materialLab.backend===name),backend,{timeout:15000})
    assert.equal(await page.evaluate(()=>materialLab.error),undefined)
    await settle()
  }
  const canvas=page.locator('#stage canvas')
  async function pixels(){
    await settle()
    const box=await canvas.boundingBox()
    assert.deepEqual([box.width,box.height],[W,H])
    const capture=()=>page.screenshot({clip:{x:Math.round(box.x),y:Math.round(box.y),width:W,height:H}})
    let first=await capture()
    for(let i=0;i<5;i++){
      const next=await capture()
      if(next.equals(first))return PNG.sync.read(next).data
      first=next
    }
    throw Error('The GPU image did not settle')
  }
  const mode=kind=>page.click('[data-material="'+kind+'"]')
  const submitCount=()=>page.evaluate(()=>materialLab.submits)
  const slider=(id,value)=>page.evaluate(([id,value])=>{
    const field=document.getElementById(id)
    field.value=value
    field.dispatchEvent(new Event('input'))
  },[id,value])
  for(const [key,backend] of [['wgpu','BrowserWebGpu'],['rustgpu','WebGL2']]){
    await page.goto(html.href+'?mode='+key)
    await wait(backend)
    const row={backend,differences:{},detail:{}}
    const base=await submitCount()
    const shots={}
    shots.liquid=await pixels()
    await page.screenshot({path:'build/'+key+'-liquid.png'})
    const r=await page.evaluate(()=>materialLab.resources())
    assert.equal(r.materialBytes,2*W*H*4)
    assert.equal(r.backingBytes,W*H*4)
    assert.equal(r.atlasBytes,2048*1024*4)
    assert.ok(r.wasmBytes>0&&r.bufferBytes>0)
    assert.equal(await page.locator('[data-live]:visible').count(),0)
    assert.ok(await page.evaluate(()=>{
      const surface=materialLab.surface
      function refused(){try{surface.releaseMaterialCache();return false}catch{return true}}
      const active=refused()
      surface.setMaterials('[]')
      const pending=refused()
      surface.setMaterials(JSON.stringify(materialLab.inspect().layers))
      return active&&pending
    }),'a displayed effect must keep its backing resources')
    await page.click('#merge')
    const separate=await pixels()
    await page.click('#bypass')
    shots.original=await pixels()
    assert.equal(await page.evaluate(()=>materialLab.resources().materialBytes),r.materialBytes)
    await page.click('#release')
    assert.equal(await page.evaluate(()=>materialLab.resources().materialBytes),0)
    assert.equal(delta(shots.original,await pixels()),0)
    row.cacheRelease=true
    assert.equal(delta(shots.original,separate,bridge),0)
    row.bridge=delta(shots.original,shots.liquid,bridge)
    assert.ok(row.bridge>2,'missing liquid bridge')
    for(const kind of ['filter','frosted']){
      await mode(kind)
      shots[kind]=await pixels()
      assert.equal(await page.evaluate(()=>materialLab.resources().materialBytes),r.materialBytes)
      await page.screenshot({path:'build/'+key+'-'+kind+'.png'})
      assert.ok(delta(shots[kind],shots.original,inside)>8)
      assert.ok(detail(shots[kind])<.65*detail(shots.original))
    }
    assert.ok(delta(shots.filter,shots.frosted,inside)>10)
    await mode('filter')
    await slider('sigma',0)
    await slider('saturation',1)
    row.neutral=delta(await pixels(),shots.original)
    assert.ok(row.neutral<.05,'neutral filter changed the scene')
    await slider('saturation',0)
    const mono=await pixels()
    const at=(W*332+421)*4
    assert.ok(Math.max(...mono.slice(at,at+3))-Math.min(...mono.slice(at,at+3))<=1)
    await mode('liquid')
    await slider('refraction',0)
    const flat=await pixels()
    row.refraction=delta(separate,flat,[245,281,289,410])
    assert.ok(row.refraction>2)
    await page.click('#reset')
    const box=await canvas.boundingBox()
    const {mouse}=page
    await mouse.move(box.x+1040,box.y+620)
    const lit=await pixels()
    row.light=delta(lit,shots.liquid,[240,200,882,510])
    assert.ok(row.light>1)
    await mouse.move(box.x+776,box.y+350)
    await mouse.down()
    await mouse.move(box.x+1020,box.y+170,{steps:10})
    await mouse.up()
    await page.waitForFunction(()=>materialLab.inspect().press===0)
    const moved=await pixels()
    assert.equal(delta(moved,shots.original,[720,295,852,422]),0)
    assert.ok(delta(moved,shots.original,[950,124,1090,244])>3)
    // Rejected updates must preserve the currently composed state.
    const rejects=await page.evaluate(()=>{
      let count=0
      for(const input of ['invalid','[{"kind":"other"}]',JSON.stringify([{...materialLab.inspect().layers[0],sigma:200}])]){
        try{materialLab.surface.setMaterials(input)}catch{count++}
      }
      materialLab.surface.presentMaterials()
      return count
    })
    assert.equal(rejects,3)
    assert.equal(delta(await pixels(),moved),0)
    await page.click('#bypass')
    assert.equal(delta(await pixels(),shots.original),0)
    assert.equal(await submitCount(),base,'Moving glass must not resubmit the scene')
    row.unchangedScene=true
    await page.click('#reset')
    await page.click('[data-scene=board]')
    shots.cards=await pixels()
    assert.equal(await page.evaluate(()=>materialLab.visible),35)
    await page.screenshot({path:'build/'+key+'-board.png'})
    await page.click('#fit')
    row.visible=await page.evaluate(()=>materialLab.visible)
    assert.equal(row.visible,10000)
    const full=await page.evaluate(()=>materialLab.resources())
    assert.equal(full.materialBytes,r.materialBytes)
    assert.ok(full.bufferBytes>r.bufferBytes&&full.atlasEntries>r.atlasEntries)
    const n=await submitCount()
    shots.all=await pixels()
    await page.click('#bypass')
    assert.ok(delta(shots.all,await pixels(),inside)>2)
    assert.equal(await submitCount(),n)
    await page.click('#fit')
    await mouse.move(box.x+90,box.y+500)
    await mouse.wheel(0,-105)
    await page.waitForFunction(()=>materialLab.inspect().scale>1)
    await page.click('#bypass')
    // Test updates to the underlying scene with the effect still active.
    // A small dirty update must look identical to the equivalent full draw.
    await page.evaluate(()=>{
      const r=materialLab.surface
      r.setMaterials(JSON.stringify([{kind:'frosted',x:200,y:200,width:320,height:180,radius:42}]))
      r.asset(24000,1,1,new Uint8Array([61,77,169,255]))
      r.drawSprites(new Float32Array([1,0,0,1140,740,1]),0,0,0,0)
      r.drawSprites(new Float32Array([24000,260,190,195,146,1]),260,190,455,336)
    })
    const partial=await pixels()
    await page.evaluate(()=>{
      const r=materialLab.surface
      r.drawSprites(new Float32Array([1,0,0,1140,740,1,24000,260,190,195,146,1]),0,0,0,0)
    })
    const repeat=await pixels()
    assert.ok(delta(partial,repeat)<.05)
    await page.evaluate(()=>{
      const r=materialLab.surface
      r.setMaterials('[]')
      r.presentMaterials()
    })
    const plain=await pixels()
    assert.ok(delta(partial,plain,inside)>5)
    assert.ok(delta(plain,shots.original,[264,194,450,330])>10)
    assert.ok(delta(plain,shots.original,[457,190,531,336])<.1)
    // A sampler footprint extending above the canvas must clamp at the edge.
    await page.evaluate(()=>{
      const r=materialLab.surface
      r.setMaterials(JSON.stringify([{kind:'liquid',x:-81,y:-66,width:420,height:230,radius:80,sigma:24,refraction:64}]))
      r.drawSprites(new Float32Array([1,0,0,1140,740,1]),0,0,0,0)
    })
    shots.clipped=await pixels()
    assert.ok(delta(shots.clipped,shots.original,[80,15,208,140])>2)
    for(const [name,image] of Object.entries(shots)){
      if(!['cards','all'].includes(name))assert.equal(delta(image,shots.original,[946,65,1100,655]),0)
      reference[name]??=image
      row.detail[name]=detail(image)
      row.differences[name]=delta(image,reference[name])
      assert.ok(row.differences[name]<1.5,'WebGL2/WebGPU mismatch '+name+' '+row.differences[name])
    }
    assert.equal(await page.evaluate(()=>materialLab.error),undefined)
    assert.deepEqual(errors,[])
    report.checks.push(row)
    console.log(row)
  }
  await page.selectOption('#engine','wgpu')
  await wait('BrowserWebGpu')
  await page.click('#memoryDetails')
  if(await page.locator('#history').isVisible()){
    for(const [backend,count] of [['wgpu',9],['rustgpu',9],['native',7]]){
      await page.selectOption('#sampleBackend',backend)
      assert.equal(await page.locator('#samples tr').count(),count)
      assert.equal(await page.locator('#samples tr').first().locator('td').last().textContent(),'0.00')
    }
    await page.screenshot({path:'build/memory-report.png'})
    if(await page.locator('#dx12Compare').isVisible()){
      const row=page.locator('#samples tr').nth(4)
      const current=await row.allTextContents()
      await page.check('#beforeDX12')
      assert.notDeepEqual(await row.allTextContents(),current)
      await page.uncheck('#beforeDX12')
      assert.deepEqual(await row.allTextContents(),current)
    }
  }
  await page.click('#dismiss')
  for(const width of [768,390,320]){
    await page.setViewportSize({width,height:840})
    await settle()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width)
    if(width===390)await page.screenshot({path:'build/materials-phone.png',fullPage:true})
  }
  assert.deepEqual(errors,[])
  await writeFile('build/material-checks.json',JSON.stringify(report,null,2)+'\n')
}finally{await browser.close()}
