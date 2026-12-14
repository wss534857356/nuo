import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { launch } from '../../../runtime/tests/browser-host/edge.mjs'

const url=new URL('../../../runtime/dist/scene-lab.html',import.meta.url)
const verifyOnly=process.argv.includes('--verify-only')
const browser=await launch()
const actions=['start','move','layer','move','layer','insert','insert','remove','remove','rename','palette','move']
const expected=[28044,72,72,72,72,72,72,44,44,40,28044,72]
const results=[]
async function run(viewport,deviceScaleFactor,full) {
  const page=await browser.newPage({viewport,deviceScaleFactor,offline:true})
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  try {
    // Both runs use the release binary. Mask only the optional capability for
    // the reference, forcing the normal Replace presenter on every commit.
    await page.addInitScript(forceFull=>{
      const get=Object.getOwnPropertyDescriptor(WebAssembly.Instance.prototype,'exports').get
      window.trace={layouts:0,packets:[]}
      Object.defineProperty(WebAssembly.Instance.prototype,'exports',{configurable:true,get(){
        const api=get.call(this)
        if(!api.rsc_stage) return api
        const wrapped={...api,
          rsc_capabilities:()=>forceFull?api.rsc_capabilities()&7:api.rsc_capabilities(),
          pui_layout(...args){window.trace.layouts++;return api.pui_layout(...args)},
          rsc_stage(slot,n,valid){
            const d=new DataView(api.memory.buffer,api.rsc_input(slot),n)
            window.trace.packets.push([d.getUint16(4,true),n])
            return api.rsc_stage(slot,n,valid)
          }
        }
        Object.defineProperty(this,'exports',{value:wrapped})
        return wrapped
      }})
    },full)
    await page.goto(url.href)
    await page.waitForFunction(()=>document.title.includes('Nuo'))
    assert.equal((await page.locator('.mast b').textContent()).trim(),'Nuo')
    const frames=[]
    for (const [i,action] of actions.entries()){
      if(i) await page.locator('#'+action).click()
      await page.waitForFunction(r=>Number(document.querySelector('[data-kind=scene]')?.dataset.revision)===r,i+1)
      const sample=await page.evaluate(async()=>{
        const el=document.querySelector('[data-kind=scene]'), d=el.dataset
        const canvas=el.querySelector('canvas')
        const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data
        const hash=await crypto.subtle.digest('SHA-256',data)
        return {sha256:Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join(''),
          packet:window.trace.packets.at(-1),layouts:window.trace.layouts,kind:+d.packetKind,bytes:+d.packetBytes,
          count:+d.shapeCount,drawn:+d.paintedCount,mode:d.rasterMode,dirtyPixels:+d.dirtyPixels,
          label:el.querySelector('[data-node="1000"]')?.getAttribute('aria-label')}
      })
      assert.deepEqual(sample.packet,[sample.kind,sample.bytes])
      assert.equal(sample.layouts,1)
      assert.equal(sample.bytes,full ? 44+28*sample.count : expected[i],action)
      assert.equal(sample.mode,full || action==='start' || action==='palette'?'full':action==='rename'?'reuse':'dirty')
      if(!full && action==='move') assert.ok(sample.drawn>0 && sample.drawn<100)
      if(action==='rename') assert.equal(sample.label,'移动方块 1')
      if(!verifyOnly && !full && i===1 && deviceScaleFactor===1)
        await page.screenshot({path:fileURLToPath(new URL('./preview.png',import.meta.url)),fullPage:true})
      frames.push({action,...sample})
    }
    assert.deepEqual(errors,[])
    return frames
  }finally{await page.close()}
}
try{
  for(const [width,height,dpr] of [[1040,750,1],[960,780,1.25],[390,844,2]]){
    const reference=await run({width,height},dpr,true)
    const frames=await run({width,height},dpr,false)
    for(const [i,f] of frames.entries()){
      assert.equal(f.sha256,reference[i].sha256,[width,dpr,i,f.action].join('/'))
      assert.equal(f.label,reference[i].label)
    }
    console.log(width,dpr,'all',frames.length,'frames match full repaint',frames[1])
    results.push({width,height,dpr,frames,reference})
  }
  if (!verifyOnly) await writeFile(new URL('./checks.json',import.meta.url),JSON.stringify({engine:browser.version(),results},null,2)+'\n')
}finally{await browser.close()}
