import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { launch } from '../../tests/browser-host/edge.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const out='../../build/react-cpui'
await mkdir(out,{recursive:true})
function node(...args) { execFileSync(process.execPath,args,{stdio:'inherit'}) }
await build({absWorkingDir:process.cwd(),entryPoints:['bridge.test.tsx'],platform:'node',bundle:true,jsx:'automatic',format:'esm',
  outfile:out+'/bridge.mjs',minify:true})
node(out+'/bridge.mjs')
node('build.mjs','--test-native')
node('build.mjs','--web','--app','../../../example/react-cpui/counter.tsx')

const browser=await launch()
const coverage=new Set()
const checks=[]
const errors=[]
try {
  const page=await browser.newPage({offline:true,viewport:{width:1060,height:760},deviceScaleFactor:1})
  page.setDefaultTimeout(5000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  const pause=()=>page.waitForTimeout(140)
  const load=async kind=>{
    const url=pathToFileURL('../../dist/'+kind+'/index.html')
    await page.goto(url.href+'?probe')
    await page.waitForFunction(()=>document.body.dataset.state==='ready')
    await page.waitForFunction(()=>document.querySelector('canvas').width===840)
    await pause()
  }
  const canvas=page.locator('canvas')
  const click=async(x,y)=>{await canvas.click({position:{x,y}});await pause()}
  const shot=async name=>{
    await page.screenshot({path:out+'/'+name+'.png'})
    const count=await canvas.evaluate(el=>{
      const ctx=document.createElement('canvas').getContext('2d')
      ctx.canvas.width=el.width
      ctx.canvas.height=el.height
      ctx.drawImage(el,0,0)
      const pixels=ctx.getImageData(0,0,el.width,el.height).data
      let ink=0
      for(let i=0;i<pixels.length;i+=4)if(pixels[i]<130 && pixels[i+3]>0)ink++
      return ink
    })
    assert.ok(count>500,'blank canvas '+name)
  }
  const nodes=async()=>{
    const rows=await page.evaluate(()=>{
      const all=[]
      const visit=n=>{all.push({kind:n.kind,...n.props});n.children.forEach(visit)}
      diagnostics.commit.nodes.forEach(visit)
      return all
    })
    return rows
  }
  const expect=async text=>{
    const rows=await nodes()
    assert.ok(rows.some(n=>n.text===text),'Missing '+text+' in '+rows.map(n=>n.text).filter(Boolean).join(' | '))
    checks.push(text)
  }
  const gallery=async name=>{
    for(const n of await nodes())coverage.add(n.kind)
    await shot(name)
  }
  await load('react-cpui')
  await expect('Component gallery')
  await page.click('a[href="#planner"]')
  await pause()
  await expect('1h 55m')
  await shot('planner')
  await click(467,360)
  await expect('2h 35m')
  await click(755,562)
  await expect('Saved')
  await click(572,562)
  await expect('1h 55m')
  await click(650,562)
  await expect('2h 35m')
  await click(155,210)
  await page.keyboard.press('Control+a')
  await page.keyboard.type('Hello React',{delay:32})
  await pause()
  await expect('Hello React')
  await page.keyboard.press('Control+a')
  await page.keyboard.type('ReactCPUI')
  await pause()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('!')
  await pause()
  await expect('ReactCPU!I')
  await click(166,137)
  await expect('Short break')
  await click(60,181)
  assert.ok((await nodes()).some(n=>n.kind==='Switch' && n.value===false))
  await page.click('a[href="#gallery"]')
  await pause()
  await expect('Created tasks: 0')
  await gallery('controls')
  await click(339,469)
  await expect('Created tasks: 1')
  await click(140,114)
  await gallery('inputs')
  await click(115,250)
  await page.keyboard.press('Control+a')
  await page.keyboard.type('CPUI test')
  await page.keyboard.press('Enter')
  await pause()
  await expect('Submitted name')
  assert.ok((await nodes()).some(n=>n.kind==='TextInput'&&n.value==='CPUI test'))
  const rect=await canvas.boundingBox()
  await page.mouse.move(rect.x+549,rect.y+243)
  await page.mouse.down()
  await page.mouse.move(rect.x+720,rect.y+243,{steps:8})
  await page.mouse.up()
  await pause()
  assert.ok((await nodes()).some(n=>n.kind==='Slider'&&n.value>45))
  await click(219,114)
  await gallery('feedback')
  await click(79,277)
  await expect('3 of 5 checks complete')
  await click(302,114)
  await gallery('layout')
  await click(514,508)
  await expect('Page 2 of 5')
  await click(522,250)
  await expect('Selected item 11')
  assert.equal(coverage.size,37)
  const events=await page.evaluate(()=>diagnostics.events)
  assert.ok(events.every((batch,i)=>batch.serial===i+1))
  await load('react-cpui-app')
  await expect('Count 0')
  await shot('counter')
  await click(454,361)
  await expect('Count 1')
  assert.deepEqual(errors,[])
  const report={browser:browser.version(),controls:[...coverage].sort(),events:events.length,checks}
  await writeFile(out+'/web.json',JSON.stringify(report,null,2)+'\n')
  console.log('Offline CPUI Wasm passed',report)
} finally { await browser.close() }
