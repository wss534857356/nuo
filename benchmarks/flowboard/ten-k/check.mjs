// Offline visual and interaction checks, independent of the timing runs.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {modes,backends,sizes} from './verify.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {PNG}=createRequire(import.meta.url)('../../../runtime/node_modules/playwright-core/lib/utilsBundle.js')
const file=new URL('build/index.html',import.meta.url).href
const evidence=existsSync('results.json')?JSON.parse(await readFile('results.json')):null
if(evidence){
  for(const [name,sha] of Object.entries(evidence.sources)){
    const bytes=await readFile(name.startsWith('/')?'build'+name:name)
    assert.equal(createHash('sha256').update(bytes).digest('hex'),sha,'changed benchmark input '+name)
  }
}
const browser=await launch()
const report={browser:browser.version(),views:[],batches:[],links:[],widths:[]}
const reference={}
const titleBox=[538,352,659,386]
function delta(a,b,[left,top,right,bottom]=[0,0,1140,740]){
  let sum=0
  for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
    const i=(1140*y+x)*4
    for(let j=i;j<i+3;j++)sum+=Math.abs(a[j]-b[j])
  }
  return +(sum/((right-left)*(bottom-top)*3)).toFixed(3)
}
function count(data,[left,top,right,bottom],test){
  let n=0
  for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
    const i=(1140*y+x)*4
    if(test(data[i],data[i+1],data[i+2]))n++
  }
  return n
}
const paper=(r,g,b)=>r<45&&g>60&&g<104&&b<93
const white=(r,g,b)=>Math.min(r,g,b)>205
const colored=(r,g,b)=>Math.max(r,g,b)-Math.min(r,g,b)>16

try{
  const page=await browser.newPage({offline:true,viewport:{width:1800,height:1050},deviceScaleFactor:1})
  page.setDefaultTimeout(15000)
  const mouse=page.mouse,canvas=page.locator('#stage canvas'),field=page.locator('#card-editor')
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  const state=()=>page.evaluate(()=>lab.inspect())
  const settle=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
  async function ready(mode,n=10000){
    await page.waitForFunction(([m,n])=>window.lab?.error||(window.lab?.ready&&lab.mode===m&&lab.count===n),[mode,n])
    const data=await page.evaluate(()=>({error:lab.error,backend:lab.backend,total:lab.cards().length,inputs:lab.inputs}))
    assert.equal(data.error,undefined)
    assert.equal(data.backend,backends[mode])
    assert.equal(data.total,n)
    report.inputs??=data.inputs
    assert.deepEqual(data.inputs,report.inputs)
    await settle()
  }
  async function table(n,range){
    if(!evidence)return
    const rows=await page.evaluate(()=>Array.from(document.querySelectorAll('[data-row]'),row=>[
      row.dataset.row,...Array.from(row.querySelectorAll('[data-field]'),cell=>cell.textContent)
    ]))
    assert.equal(rows.length,4)
    for(const [mode,...fields] of rows){
      const stats=evidence.summary[n][range][mode]
      assert.deepEqual(fields,['drag','pan','zoom','batch','memory'].map(k=>stats[k].toFixed(k==='memory'?0:2)))
    }
  }
  // Use compositor screenshots: OffscreenCanvas has already been transferred.
  async function pixels(){
    await settle()
    const {x,y,width,height}=await canvas.boundingBox()
    assert.deepEqual([width,height],[1140,740])
    const read=()=>page.screenshot({clip:{x:Math.round(x),y:Math.round(y),width,height}})
    let shot=await read()
    for(let i=0;i<5;i++){
      const next=await read()
      if(shot.equals(next))return PNG.sync.read(next).data
      shot=next
    }
    throw Error('Canvas did not settle')
  }
  const at=async(x,y)=>{
    const b=await canvas.boundingBox()
    return [b.x+x*b.width/1140,b.y+y*b.height/740]
  }
  async function undo(hash){
    await page.click('#undo')
    assert.equal((await state()).hash,hash,'undo must restore the entire model')
  }
  for(const mode of modes){
    await page.goto(file+'?count=10000&mode='+mode)
    await ready(mode)
    for(const view of ['near','fit']){
      await page.click('#'+view)
      const s=await state(),near=view==='near',base=await pixels()
      await table(10000,near?'near':'all')
      const row={mode,view,visible:s.visible,hash:s.hash}
      if(near){
        assert.deepEqual(s.center,[570,370])
        row.paper=count(base,titleBox,paper)
        row.text=count(base,titleBox,white)
        assert.ok(row.paper>1900&&row.text>75,'missing green card or white title')
      }else{
        assert.equal(s.visible,10000)
        row.colored=count(base,[0,0,1140,740],colored)
        assert.ok(row.colored>100000,'empty overview')
      }
      reference[view]??=base
      row.mean=delta(base,reference[view])
      assert.ok(row.mean<(near?7:18),'backend image mismatch: '+JSON.stringify(row))
      if(mode===modes[0])await page.screenshot({path:'build/'+(near?'preview':'overview')+'.png',fullPage:true})
      const [x,y]=await at(...s.center)
      await mouse.move(x,y)
      await mouse.down()
      await mouse.move(x+112,y+26,{steps:4})
      const moved=await pixels()
      // This strip contains many untouched cards, outside the moved card and
      // its connectors. A missing or flipped RenderTexture must not pass.
      const strip=[20,25,1120,173]
      row.staticMean=delta(base,moved,strip)
      assert.ok(row.staticMean<3&&count(moved,strip,colored)>22000,'static cards lost: '+JSON.stringify(row))
      if(near){
        assert.ok(count(moved,[650,378,771,412],white)>65,'missing dragged title')
        assert.ok(count(moved,[490,342,555,400],paper)<150,'old card still visible')
      }
      await mouse.up()
      assert.notEqual((await state()).hash,s.hash)
      await undo(s.hash)
      if(near){
        await page.click('#batch')
        row.batchDelta=delta(base,await pixels(),titleBox)
        assert.ok(row.batchDelta>50,'center card color was not updated')
        await undo(s.hash)
        assert.ok(delta(base,await pixels(),titleBox)<1,'batch undo left stale pixels')
        // Cross a whole column so the renderer has to bring new cards in.
        await mouse.move(...await at(700,432))
        await mouse.down()
        await mouse.move(...await at(442,432),{steps:9})
        await mouse.up()
        const panned=await state(),fresh=await pixels()
        assert.equal(panned.hash,s.hash)
        assert.ok(Math.abs(panned.x-s.x+258)<1)
        assert.ok(count(fresh,[252,340,382,405],paper)>4700,'camera did not translate card')
        assert.ok(count(fresh,[1040,196,1139,467],colored)>6500,'new column was not painted')
        await page.click('#near')
      }else{
        // Edit the very last card at overview scale, including when the
        // last row is incomplete. The input must stay inside the panel.
        const last=await page.evaluate(()=>lab.cards().at(-1))
        await mouse.dblclick(...await at(s.x+last.x*s.scale,s.y+last.y*s.scale))
        assert.equal(await field.inputValue(),last.title)
        await field.fill('末张卡片')
        await field.press('Enter')
        assert.equal(await page.evaluate(()=>lab.cards().at(-1).title),'末张卡片')
        await undo(s.hash)
        await mouse.move(...await at(570,370))
        await mouse.wheel(0,-115)
        await page.waitForFunction(scale=>lab.inspect().scale>scale,s.scale)
        const after=await state(),zoomed=await pixels()
        assert.equal(after.hash,s.hash)
        assert.ok(after.visible<s.visible)
        reference.zoom??=zoomed
        row.zoomMean=delta(reference.zoom,zoomed)
        assert.ok(row.zoomMean<18&&delta(base,zoomed)>6,'zoom did not repaint correctly')
      }
      report.views.push(row)
    }
  }

  await page.click('#near')
  const initial=await state(),center=await at(...initial.center)
  await mouse.move(...await at(700,432))
  await mouse.down()
  await mouse.move(...await at(730,456),{steps:3})
  await mouse.up()
  const shifted=await state()
  assert.equal(shifted.hash,initial.hash)
  assert.ok(Math.abs(shifted.x-initial.x-30)<1&&Math.abs(shifted.y-initial.y-24)<1)
  await page.click('#near')
  async function edit(expected,value,key){
    await mouse.dblclick(...center)
    assert.equal(await field.inputValue(),expected)
    await field.fill(value)
    if(key)await field.press(key)
    else await mouse.click(...await at(700,432))
    assert.equal(await field.count(),0)
  }
  const before=await pixels()
  await edit('产品方案','设计评审','Enter')
  const renamed=(await state()).hash
  assert.notEqual(renamed,initial.hash)
  report.titleDelta=delta(before,await pixels(),titleBox)
  assert.ok(report.titleDelta>5,'new title not painted')
  await page.selectOption('#engine','rustgpu')
  await ready('rustgpu')
  assert.equal((await state()).hash,renamed)
  await edit('设计评审','放弃改动','Escape')
  assert.equal((await state()).hash,renamed)
  await edit('设计评审','点击保存')
  assert.notEqual((await state()).hash,renamed)
  await undo(renamed)
  await undo(initial.hash)
  for(const side of [-1,1]){
    await mouse.move(...await at(570+side*101,370))
    await mouse.down()
    await mouse.move(...await at(570+side*258,370),{steps:6})
    await mouse.up()
    assert.equal((await state()).edges,initial.edges+1)
    await undo(initial.hash)
    report.links.push(side)
  }
  const anchor=[357,309]
  await mouse.move(...await at(...anchor))
  await mouse.wheel(0,-100)
  await page.waitForFunction(scale=>lab.inspect().scale!==scale,initial.scale)
  const z=await state()
  assert.ok(z.scale>initial.scale)
  for(const [axis,i] of [['x',0],['y',1]]){
    const projected=(anchor[i]-initial[axis])*z.scale/initial.scale+z[axis]
    assert.ok(Math.abs(projected-anchor[i])<1,'wheel shifted pointer anchor')
  }
  report.zoom=z.scale
  for(const n of sizes){
    await page.click('[data-count="'+n+'"]')
    await ready('rustgpu',n)
    await table(n,'near')
    const original=await state()
    await page.evaluate(()=>{window.prior=lab.cards().map(c=>({...c}))})
    await page.click('#batch')
    const changed=await page.evaluate(()=>{
      let updates=0
      lab.cards().forEach((c,i)=>{
        const p=prior[i]
        if(c.id!==p.id||c.x!==p.x||c.y!==p.y)throw Error('Batch changed geometry')
        if((c.title!==p.title)!==(c.kind!==p.kind))throw Error('Missing title or color update')
        if(c.title!==p.title)updates++
      })
      delete window.prior
      return updates
    })
    assert.equal(changed,n/10)
    await undo(original.hash)
    report.batches.push({count:n,changed})
    await page.click('#fit')
    assert.equal((await state()).visible,n)
    await table(n,'all')
    await page.click('#near')
  }
  report.cache=await page.evaluate(()=>lab.stats())
  // Both entry points share one retained framebuffer. A rejected packet must
  // leave it usable. Switching back to a small widget patch must repaint the
  // untouched widget as well, even outside the damaged area.
  report.renderer={}
  for(const mode of ['rustgpu','wgpu']){
    await page.selectOption('#engine',mode)
    await ready(mode)
    const info=await page.evaluate(async mode=>{
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=96
      canvas.style.cssText='position:fixed;left:0;top:0;z-index:99;width:96px;height:96px'
      document.body.append(canvas)
      const target=canvas.transferControlToOffscreen()
      const gpu=mode==='wgpu'
      const gl=gpu?null:target.getContext('webgl2',{alpha:false,antialias:false})
      const raster=gpu?await wgpu_bindings.Raster.forCanvas(target,96,96,true)
        :new rustgpu_bindings.Raster(96,96,96,96,true,gl)
      const box=(token,x)=>({token,kind:'box',x,y:32,width:20,height:20,background:'#145C50'})
      raster.draw(JSON.stringify({nodes:[box(1,4),box(2,70)]}),'')
      const patch=JSON.stringify({tokens:[1],dx:2,dy:2,paths:[]})
      const partial=JSON.parse(raster.draw('',patch))
      raster.drawSprites(new Float32Array([-1,0,0,96,96,1]),0,0,0,0)
      let rejected=false
      try{raster.drawSprites(new Float32Array([400,0,0,96,96,1]),0,0,0,0)}catch{rejected=true}
      const restored=JSON.parse(raster.draw('',patch))
      window.disposeProbe=()=>{raster.free();canvas.remove()}
      if(gpu){
        const adapter=await navigator.gpu.requestAdapter()
        return {partial,restored,rejected,adapter:[adapter.info.vendor,adapter.info.architecture]}
      }
      const ext=gl.getExtension('WEBGL_debug_renderer_info')
      return {partial,restored,rejected,adapter:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null}
    },mode)
    assert.ok(info.rejected&&info.partial.dirty&&info.partial.painted===1)
    assert.ok(info.restored.dirty===null&&info.restored.painted===2)
    await settle()
    const rgb=PNG.sync.read(await page.screenshot({clip:{x:0,y:0,width:96,height:96}})).data
    const index=(40*96+80)*4
    assert.ok(paper(...rgb.subarray(index,index+3)),'lost untouched widget')
    report.renderer[mode]=info
    await page.evaluate(()=>disposeProbe())
  }
  for(const width of [768,390,320]){
    await page.setViewportSize({width,height:850})
    await settle()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width)
    if(width===390)await page.screenshot({path:'build/phone.png',fullPage:true})
    report.widths.push(width)
  }
  assert.deepEqual(errors,[])
  await writeFile('build/checks.json',JSON.stringify(report,null,2)+'\n')
  console.log(report)
}finally{await browser.close()}
