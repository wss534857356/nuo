import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {fileURLToPath} from 'node:url'
import {writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'

const {PNG}=createRequire(import.meta.url)('../../../runtime/node_modules/playwright-core/lib/utilsBundle.js')
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const browser=await launch()
const entry=new URL('./build/index.html',import.meta.url).href
const proof={browser:browser.version(),checks:[],comparison:[],incremental:[]}
const modes=['cpui','rustgpu','skcpu','skgpu']
function difference(a,b){
  assert.equal(a.length,b.length)
  let pixels=0,max=0,sum=0
  for(let i=0;i<a.length;i+=4){
    let m=0
    for(let j=0;j<3;j++){
      const v=Math.abs(a[i+j]-b[i+j])
      sum+=v
      m=Math.max(m,v)
    }
    if(m)pixels++
    max=Math.max(max,m)
  }
  return {pixels,max,mean:+(sum/(a.length/4*3)).toFixed(4)}
}
try{
  const page=await browser.newPage({offline:true,viewport:{width:1660,height:1020}})
  // Observe actual browser calls independently from counters in the renderer.
  // Never instrument benchmark runs.
  await page.addInitScript(()=>{
    if(new URLSearchParams(location.search).get('mode')!=='rustgpu')return
    const calls=window.observed={draws:0,blits:0,readbacks:0,textures:0,errors:[],instances:0,bytes:0}
    const proto=WebGL2RenderingContext.prototype
    for(const method of ['drawArraysInstanced','blitFramebuffer','bufferData','readPixels','texSubImage2D']){
      const f=proto[method]
      proto[method]=function(...args){
        const result=f.apply(this,args)
        if(method==='bufferData')calls.bytes=args[1].byteLength
        if(method==='texSubImage2D')calls.textures++
        if(method==='readPixels')calls.readbacks++
        if(method==='drawArraysInstanced'){calls.draws++;calls.instances=args[3]}
        if(method==='blitFramebuffer')calls.blits++
        const err=this.getError()
        if(err)calls.errors.push([method,err])
        return result
      }
    }
  })
  const errors=[],mouse=page.mouse,canvas=page.locator('#stage canvas')
  page.setDefaultTimeout(12000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  const settled=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
  const wait=async()=>{
    await page.waitForFunction(()=>experiment.error||experiment.last?.seq===experiment.sent)
    const t=await page.evaluate(()=>experiment)
    assert.equal(t.error,undefined)
    return t
  }
  async function read(name){
    await settled()
    let old=await canvas.screenshot()
    for(let i=0;i<6;i++){
      const next=await canvas.screenshot()
      if(next.equals(old))break
      assert.ok(i<5,'canvas did not settle')
      old=next
    }
    if(name)await writeFile('build/'+name+'.png',old)
    const image=PNG.sync.read(old)
    assert.equal(image.width,1140)
    assert.equal(image.height,740)
    const {data}=image
    let dark=0
    for(let i=0;i<data.length;i+=4)if(data[i]<42&&data[i+1]>60&&data[i+1]<100&&data[i+2]<100)dark++
    assert.ok(dark>300,'No dark green card')
    return data
  }
  for(const all of [true,false]){
    const baseline=new Map()
    let geometry
    for(const mode of modes){
      const reference=new Map()
      for(const incremental of [false,true]){
        await page.goto(entry+'?mode='+mode+(incremental?'':'&full')+(all?'':'&viewport'))
        await page.addStyleTag({content:'#stage{position:fixed;inset:0 auto auto 0;z-index:10;width:1140px;height:740px;border-radius:0}'})
        const init=await wait()
        const {last:{x,y,cards,edges,backend},width,height,scale,ox,oy}=init
        assert.deepEqual([cards,edges,backend],[200,3,{cpui:'CPUI',rustgpu:'Rust WebGL2',skcpu:'CPU',skgpu:'WebGL2'}[mode]])
        assert.equal(width,all?4160:1140)
        const at=(x,y)=>[ox+x*scale,oy+y*scale]
        const coords=[],hashes={}
        async function capture(step){
          const snap=await read([mode,all?'all':'near',incremental?'dirty':'full',step].join('-'))
          hashes[step]=createHash('sha256').update(snap).digest('hex')
          if(!incremental){
            reference.set(step,snap)
            if(mode==='cpui')baseline.set(step,snap)
            else{
              const delta=difference(snap,baseline.get(step))
              proof.comparison.push({all,mode,step,...delta})
              assert.ok(delta.mean<6,'unexpected cross-renderer divergence '+JSON.stringify(delta))
            }
          }else{
            const diff=difference(snap,reference.get(step))
            proof.incremental.push({all,mode,step,...diff})
            if(diff.pixels)console.log('delta',all,mode,step,diff)
          }
        }
        const move=async(step,x,y,links=3)=>{
          const before=mode==='rustgpu'?await page.evaluate(()=>observed):null
          await mouse.move(...at(x,y))
          const {last}=await wait()
          assert.equal(last.changed,links)
          assert.ok(last.patch)
          assert.equal(!!last.paint.dirty,incremental)
          if(before){
            const after=await page.evaluate(()=>observed)
            assert.equal(after.draws-before.draws,1)
            assert.equal(after.blits-before.blits,1)
            assert.equal(after.textures,before.textures)
            assert.equal(after.bytes,last.paint.uploadedBytes)
            assert.equal(after.instances,last.paint.instances)
            assert.equal(after.bytes,64*after.instances)
            assert.equal(after.readbacks,0)
            assert.deepEqual(after.errors,[])
          }
          coords.push([last.x,last.y,last.changed,last.paint.total])
          await capture(step)
        }
        await capture('first')
        await mouse.move(...at(x,y))
        await mouse.down()
        await wait()
        await move('short',x+24.5,y+9.75)
        await move('overlap',x+(all?260:360),y+224)
        await move('reverse',x+(all?-368:-320),y-185)
        await move('dragged',x+130,y+18)
        await mouse.up()
        await wait()
        await capture('released')
        assert.equal(new Set(Object.values(hashes)).size,6)
        await mouse.click(...at(width-177,37))
        await wait()
        assert.ok((await read()).equals(reference.get('first')),'undo pixels')
        await mouse.move(...at(x,y-112))
        await mouse.down()
        await wait()
        await move('isolated',x+33,y-97,0)
        await move('corner',width-20,height-12,0)
        await page.keyboard.press('Escape')
        await mouse.up()
        await wait()
        assert.ok((await read()).equals(reference.get('first')),'cancel pixels')
        if(!all){
          await mouse.move(...at(x+112,y))
          await mouse.down()
          await mouse.move(...at(930,600))
          await mouse.up()
          assert.equal((await wait()).last.edges,4)
          await mouse.click(...at(width-177,37))
          await wait()
          assert.ok((await read()).equals(reference.get('first')),'link undo pixels')
        }
        geometry??=coords
        assert.deepEqual(coords,geometry)
        const observed=mode==='rustgpu'?await page.evaluate(()=>window.observed):undefined
        if(observed){
          assert.deepEqual(observed.errors,[])
          assert.equal(observed.draws,observed.blits)
        }
        proof.checks.push({all,mode,incremental,hashes,coords,observed})
        console.log('passed',all,mode,incremental)
      }
    }
  }
  await page.goto(entry)
  await wait()
  await page.setViewportSize({width:1440,height:900})
  await settled()
  await page.screenshot({path:'build/preview.png',fullPage:true})
  await page.uncheck('#overview')
  await wait()
  await settled()
  await page.screenshot({path:'build/near.png',fullPage:true})
  for(const mode of [...modes,'cpui']){
    await page.click('[data-mode='+mode+']')
    const t=await wait()
    assert.equal(t.mode,mode)
    assert.equal(t.width,1140)
    assert.equal(await page.getAttribute('[data-row='+mode+']','aria-current'),'true')
    await settled()
  }
  for(const width of [768,390,320]){
    await page.setViewportSize({width,height:840})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(width===390)await page.screenshot({path:'build/phone.png',fullPage:true})
  }
  assert.deepEqual(errors,[])
  await writeFile('build/checks.json',JSON.stringify(proof,null,2)+'\n')
  assert.deepEqual(proof.incremental.filter(row=>row.pixels),[])
}finally{await browser.close()}
