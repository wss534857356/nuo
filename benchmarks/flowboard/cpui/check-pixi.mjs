// Functional and visual acceptance is separate from the timed browser runs.
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const {PNG}=createRequire(import.meta.url)('../../../runtime/node_modules/playwright-core/lib/utilsBundle.js')
const file=new URL('build/compare-pixi.html',import.meta.url).href
const benchmark=JSON.parse(await readFile('pixi-results.json','utf8'))
const b=await launch()
const proof={browser:b.version(),inputs:benchmark.inputs,checks:[],warnings:[]}
const modes=['rustgpu','pixigl','wgpu','pixigpu']
const names=['Rust WebGL2','PixiJS WebGL2','BrowserWebGpu','PixiJS WebGPU']
function delta(a,b){
  assert.equal(a.length,b.length)
  let sum=0
  for(let i=0;i<a.length;i++)if(i%4!==3)sum+=Math.abs(a[i]-b[i])
  return +(sum/(a.length/4*3)).toFixed(4)
}

try{
  const page=await b.newPage({offline:true,viewport:{width:1440,height:900}})
  page.setDefaultTimeout(16000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',req=>{if(/^https?:/.test(req.url()))errors.push(req.url())})
  page.on('console',m=>{
    if(m.type()==='error')errors.push(m.text())
    if(m.type()==='warning'&&!proof.warnings.includes(m.text()))proof.warnings.push(m.text())
  })
  await page.addInitScript(()=>{
    window.probe={lost:0,errors:[],draws:0,submits:0,nativeText:0}
    for(const proto of [CanvasRenderingContext2D.prototype,OffscreenCanvasRenderingContext2D.prototype]){
      for(const name of ['measureText','fillText','strokeText']){
        const fn=proto[name]
        proto[name]=function(...args){probe.nativeText++;return fn.apply(this,args)}
      }
    }
    const gl=WebGL2RenderingContext.prototype
    for(const key of ['drawElements','drawArraysInstanced','drawArrays']){
      const fn=gl[key]
      gl[key]=function(...args){probe.draws++;return fn.apply(this,args)}
    }
    if(typeof GPUQueue!=='undefined'){
      const submit=GPUQueue.prototype.submit
      GPUQueue.prototype.submit=function(...args){probe.submits++;return submit.apply(this,args)}
      const configure=GPUCanvasContext.prototype.configure
      GPUCanvasContext.prototype.configure=function(options){
        options.device.addEventListener('uncapturederror',e=>probe.errors.push(e.error.message))
        const info=options.device.adapterInfo
        if(info)probe.adapter={vendor:info.vendor,architecture:info.architecture,fallback:info.isFallbackAdapter}
        return configure.call(this,options)
      }
    }
  })
  const canvas=page.locator('#stage canvas'),mouse=page.mouse,editor=page.locator('#card-editor')
  const settle=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
  async function ready(){
    await page.waitForFunction(()=>window.experiment?.error||window.experiment?.last)
    const result=await page.evaluate(()=>experiment)
    assert.equal(result.error,undefined)
    assert.equal(result.last.cards,200)
    assert.equal(result.last.edges,3)
    return result
  }
  async function pixels(){
    await settle()
    let shot=await canvas.screenshot()
    for(let i=0;i<6;i++){
      const next=await canvas.screenshot()
      if(shot.equals(next))break
      assert.ok(i<5,'canvas not stable')
      shot=next
    }
    const image=PNG.sync.read(shot)
    assert.deepEqual([image.width,image.height],[1140,740])
    return image.data
  }
  for(const all of [true,false]){
    let baseline
    for(const mode of modes){
      await page.goto(file+'?mode='+mode+(all?'':'&viewport'))
      const init=await ready()
      assert.equal(init.mode,mode)
      assert.deepEqual(init.inputs,benchmark.inputs)
      assert.equal(init.last.backend,names[modes.indexOf(mode)])
      assert.equal(await page.evaluate(()=>NuoPixi.VERSION),benchmark.inputs.pixiVersion)
      assert.equal(await page.locator('[data-row='+mode+']').getAttribute('aria-current'),'true')
      const row=benchmark.summary[all?'all':'viewport'][mode]
      assert.deepEqual(await page.locator('tr[aria-current=true] td').allTextContents(),
        ['move','p95','cpu','memory'].map(k=>row[k].toFixed(k==='cpu'||k==='memory'?1:2)))
      await page.addStyleTag({content:'#stage{position:fixed;inset:0 auto auto 0;z-index:10;width:1140px;height:740px;border-radius:0}'})
      const at=(x,y)=>[init.ox+init.scale*x,init.oy+init.scale*y]
      const {x,y}=init.last
      const frames={},hashes={},undoChecks={}
      async function restored(step){
        const last=await page.evaluate(()=>experiment.last)
        assert.deepEqual([last.x,last.y,last.edges,last.patch],[x,y,3,false])
        const screen=await pixels()
        let changed=0,peak=0
        for(let k=0;k<screen.length;k+=4){
          if(screen.readUInt32LE(k)===frames.first.readUInt32LE(k))continue
          changed++
          for(let j=0;j<4;j++)peak=Math.max(peak,Math.abs(screen[k+j]-frames.first[k+j]))
        }
        // A repeated multisampled Pixi draw can differ by a few color levels
        // at rounded corners. Count and bound both the area and deviation.
        undoChecks[step]={changed,peak}
        const tolerance=mode.startsWith('pixi')?1:0
        assert.ok(changed<=16*tolerance&&peak<=8*tolerance,
          'undo '+JSON.stringify({mode,step,changed,peak}))
      }
      async function capture(name){
        const data=frames[name]=await pixels()
        hashes[name]=createHash('sha256').update(data).digest('hex')
        const last=await page.evaluate(()=>experiment.last)
        const [cx,cy]=at(last.x,last.y)
        let hit=0,n=0
        for(let j=Math.ceil(cy-init.scale*34);j<cy+init.scale*34;j++)
          for(let i=Math.ceil(cx-init.scale*85);i<cx+init.scale*85;i++){
            const k=(1140*j+i)*4
            if(Math.abs(data[k]-22)<7&&Math.abs(data[k+1]-78)<7&&Math.abs(data[k+2]-69)<7)hit++
            n++
          }
        assert.ok(hit/n>.43,'product card missing for '+mode+' '+name)
      }
      await capture('first')
      const firstDraws=await page.evaluate(()=>probe.draws)
      await mouse.move(...at(x,y))
      await mouse.down()
      const before=await page.evaluate(()=>({...probe,layouts:experiment.last.layouts}))
      for(const [step,dx,dy] of [['short',30,15],['overlap',all?260:360,224],['reverse',-80,-40],['dragged',145,30]]){
        await mouse.move(...at(x+dx,y+dy))
        const last=await page.evaluate(()=>experiment.last)
        assert.ok(last.patch&&last.changed===3&&last.layouts===before.layouts)
        assert.ok(Math.abs(last.x-x-dx)<.01&&Math.abs(last.y-y-dy)<.01)
        if(mode.startsWith('pixi'))assert.ok(last.paint.cached>0&&last.paint.updated===12)
        await capture(step)
      }
      const after=await page.evaluate(()=>probe)
      assert.ok(mode==='pixigl'||mode==='rustgpu'?after.draws>before.draws:after.submits>before.submits)
      await mouse.up()
      await capture('released')
      const undo=()=>mouse.click(...at(init.width-177,37))
      await undo()
      await restored('drag')
      await mouse.dblclick(...at(x,y))
      assert.equal(await editor.inputValue(),'产品方案')
      await editor.fill('可编辑标题')
      await editor.press('Enter')
      await capture('edited')
      await mouse.dblclick(...at(x,y))
      assert.equal(await editor.inputValue(),'可编辑标题')
      await editor.press('Escape')
      await undo()
      await restored('edit')
      if(!all){
        await mouse.move(...at(x+112,y))
        await mouse.down()
        await mouse.move(...at(x+360,y+224))
        await mouse.up()
        assert.equal(await page.evaluate(()=>experiment.last.edges),4)
        await capture('linked')
        await undo()
        await restored('link')
      }
      assert.equal(new Set(Object.values(hashes)).size,Object.keys(hashes).length)
      if(!mode.startsWith('pixi'))baseline=frames
      const errorsRGB=Object.fromEntries(Object.entries(frames).map(([k,data])=>[k,delta(baseline[k],data)]))
      assert.ok(Math.max(...Object.values(errorsRGB))<6,'check colors and geometry '+JSON.stringify(errorsRGB))
      const checks=await page.evaluate(()=>probe)
      assert.equal(checks.nativeText,0)
      assert.deepEqual(checks.errors,[])
      proof.checks.push({mode,all,hashes,meanRGBDeviation:errorsRGB,checks,undoChecks,firstDraws,
        moveDraws:after.draws-before.draws,moveSubmits:after.submits-before.submits})
      console.log('passed',mode,all,errorsRGB)
    }
  }
  await page.goto(file+'?viewport')
  const init=await ready()
  assert.equal(init.mode,'pixigl')
  await settle()
  await page.screenshot({path:'build/pixi-preview.png',fullPage:true})
  const rect=await canvas.boundingBox()
  const x=rect.x+rect.width/2,y=rect.y+rect.height*376/740
  await mouse.dblclick(x,y)
  await editor.fill('跨引擎改名')
  await editor.press('Enter')
  for(const mode of ['pixigpu','rustgpu','wgpu','pixigl']){
    await page.click('[data-mode='+mode+']')
    const t=await ready()
    assert.equal(t.mode,mode)
    await mouse.dblclick(x,y)
    assert.equal(await editor.inputValue(),'跨引擎改名')
    await editor.press('Escape')
  }
  await page.check('#overview')
  assert.equal((await ready()).width,4160)
  await settle()
  await page.screenshot({path:'build/pixi-all.png',fullPage:true})
  for(const width of [1024,768,390,320]){
    await page.setViewportSize({width,height:875})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width)
    if(width===390)await page.screenshot({path:'build/pixi-phone.png',fullPage:true})
  }
  assert.deepEqual(errors,[])
  console.log('warnings',proof.warnings)
  await writeFile('build/pixi-checks.json',JSON.stringify(proof,null,2)+'\n')
}finally{await b.close()}
