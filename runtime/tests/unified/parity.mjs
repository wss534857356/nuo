import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { launch } from '../browser-host/edge.mjs'

// Native acceptance records are captured before the first interaction. Compare
// on exactly the same client viewport, independent of the OS title bar.
const json = async path=>JSON.parse(await readFile(path,'utf8'))
const digest = async path=>createHash('sha256').update(await readFile(path)).digest('hex')
const base='build/unified'
const common={}
const result={}
const browser=await launch()
try {
  assert.deepEqual(await readdir('../example/react/counter'),['App.tsx'])
  for(const app of ['counter','pomodoro','whiteboard','flowboard','typography','materials']){
    const dir='dist/'+app
    const manifest=await json(base+'/apps/'+app+'/manifest.json')
    const native=await json(base+'/check-windows/'+app+'/frame.json')
    const verification=await json(base+'/check-windows/'+app+'/verification.json')
    const sameFiles=['app.js','app.json', ...Object.keys(manifest.assets).map(s=>'assets/'+s)]
    for(const f of sameFiles){
      const win=await digest(dir+'/windows/'+f)
      assert.equal(await digest(dir+'/web/'+f),win,app+'/'+f)
      if(f==='app.js') {
        assert.equal(manifest.appJS,win)
        assert.equal(verification.hashes[f],win)
      }
    }
    for(const f of ['windows/NuoHost.exe','windows/NuoHost.dll','windows/scene.dll','windows/host.js',
      'web/host.js','web/scene.wasm','web/style.css','web/index.html','web/worker.html','web/canvaskit.wasm']){
      const h=await digest(dir+'/'+f)
      common[f]??=h
      assert.equal(h,common[f],app+' used a different host '+f)
      if(f.startsWith('windows/'))assert.equal(h,verification.hashes[f.slice(8)])
    }
    const viewport=native.viewport
    const page=await browser.newPage({viewport,offline:true})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(pathToFileURL(resolve(dir,'index.html')).href)
    await page.waitForSelector('#app[data-ready=true]',{timeout:7000})
    const observed=await page.evaluate(()=>Object.fromEntries(Array.from(
      document.querySelectorAll('[data-testid]'),el=>{
        const {x,y,width,height}=el.getBoundingClientRect()
        return [el.dataset.testid,{x,y,width,height,kind:el.dataset.kind}]
      })))
    const records=[]
    for(const n of native.nodes){
      const web=observed[n.testId]
      assert.equal(web?.kind,n.kind,n.testId+' missing')
      const fields=['x','y','width','height']
      const delta=Math.max(...fields.map(field=>Math.abs(n[field]-web[field])))
      records.push({testId:n.testId,native:fields.map(k=>n[k]),web:fields.map(k=>web[k]),delta})
    }
    assert.equal(records.length,Object.keys(observed).length)
    assert.ok(records.length>0)
    if(app==='typography') {
      const states=Object.fromEntries(verification.states.map(s=>[s.name,s]))
      const paragraphs=[]
      for(const [name,action] of [['first'],['narrow','width1'],['justify','align2'],['ellipsis','trim'],
          ['punctuation','sample1'],['emoji','sample2'],['edited'],['compact']]){
        if(name==='punctuation') await page.getByTestId('trim').click()
        if(action) await page.getByTestId(action).click()
        if(name==='edited') await page.getByTestId('edit').fill(states.edited.nodes.passage.text)
        if(name==='compact'){
          await page.getByTestId('reset').click()
          const {width,height}=states.compact
          await page.setViewportSize({width,height})
          await page.waitForFunction(w=>document.querySelector('[data-testid=passage]').offsetWidth===w,
            states.compact.nodes.passage.width)
        }
        for(const id of ['probe','passage','explain']){
          const expected=states[name].nodes[id].visibleLines
          const actual=await page.getByTestId(id).locator('[data-line]').allTextContents()
          assert.deepEqual(actual,expected.map(l=>l.text),name+'/'+id)
          paragraphs.push({name,id,lines:actual})
        }
      }
      await writeFile(base+'/text-parity.json',JSON.stringify(paragraphs,null,2)+'\n')
    }
    assert.deepEqual(errors,[])
    const largestDelta=Math.max(...records.map(r=>r.delta))
    console.log(app,viewport,records.length+' controls', 'max delta:',largestDelta,'DIP')
    result[app]={appJS:manifest.appJS,viewport,records,largestDelta}
    await page.close()
  }
}finally{await browser.close()}
await writeFile(base+'/parity.json',JSON.stringify({common,apps:result},null,2)+'\n')
// Some intrinsic text metrics differ by a fraction of a DIP.
for(const [name,r] of Object.entries(result)) assert.ok(r.largestDelta<=1,name+' divergent layout')
console.log('Same per-app bundle on both targets, same host across all applications.')

