import { launch } from '../../runtime/tests/browser-host/edge.mjs'
import { readFile,writeFile,mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
await mkdir('build',{recursive:true})
const sha=data=>createHash('sha256').update(data).digest('hex')
const summary=JSON.parse(await readFile('results/summary.json'))
const manifest=JSON.parse(await readFile('results/web.json')).manifest
const module=await readFile('artifacts/pretext.mjs','utf8')
for (const [key,name] of [['port','pretext.wasm'],['dll','pretext.dll']])
  assert.equal(sha(await readFile('artifacts/'+name)),manifest.files[key].sha256)
const browser=await launch()
const verified=[]
try{
  for(const width of [1360,390,320]){
    const page=await browser.newPage({viewport:{width,height:width>700?890:844},offline:true})
    const issues=[]
    page.on('pageerror',e=>issues.push(e.message))
    page.on('request',r=>{if(/^https?:/.test(r.url()))issues.push(r.url())})
    page.setDefaultTimeout(6000)
    await page.goto(new URL('./index.html',import.meta.url).href)
    await page.waitForSelector('html[data-ready=true]')
    assert.match(await page.title(),/^Nuo/)
    assert.equal(await page.locator('.brand strong').textContent(),'Nuo')
    const render=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
    await render()
    assert.equal(await page.locator('[data-engine] canvas').count(),3)
    assert.equal(await page.locator('[data-engine=wasm] .path').textContent(),'C++ / Wasm')
    assert.equal(await page.locator('#reports [data-key]').count(),14)
    assert.equal(await page.locator('#heap tr').count(),5)
    assert.deepEqual(await page.evaluate(()=>window.abResults),summary)
    if(width===1360)await page.screenshot({path:'build/playground.png'})
    if(width===390)await page.screenshot({path:'build/mobile.png',fullPage:true})
    for(const id of ['progress','url','soft']){
      await page.locator('[data-sample='+id+']').click()
      await render()
      const route=await page.locator('[data-engine=wasm] .path').textContent()
      assert.equal(route,id==='soft'?'Pretext JS 回退':'C++ / Wasm')
      if(id==='progress'){
        assert.equal(await page.inputValue('#widthValue'),'81')
        assert.deepEqual(await page.locator('.panel .lines').allTextContents(),['3 行','3 行','3 行'])
        await page.locator('#raw summary').click()
        await page.locator('#rows tr').last().waitFor()
        assert.equal(await page.locator('#rows tr').count(),3)
        assert.match(await page.locator('#rows tr').nth(1).textContent(),/75% · React/)
      }
      if(id==='url')assert.ok(await page.locator('#rows .different').count()>0)
    }
    await page.locator('#reset').click()
    await page.fill('#text','hello 多平台排版 👩‍💻 '.repeat(25))
    await page.fill('#maxLinesValue','2')
    await render()
    assert.deepEqual(await page.locator('.panel .lines').allTextContents(),['2 行','2 行','2 行'])
    assert.equal(await page.locator('.status.cut').count(),3)
    await page.locator('#reset').click()
    await page.locator('#memory summary').click()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    const standalone=await page.evaluate(async source=>{
      const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}))
      const {createPretextWasm}=await import(url)
      URL.revokeObjectURL(url)
      const api=createPretextWasm()
      const font='400 16px "Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif'
      const p=api.prepare('项目进度 75% · React 19.3.1',font)
      const q=api.prepare('soft\u00adhyphenation',font)
      const result=[p.engine,p.layout(81,21),p.layoutWithLines(81,21).lines.map(l=>l.text.trimEnd()),q.engine]
      p.dispose()
      api.dispose()
      try{q.layout(110,21);return null}catch{return result}
    },module)
    assert.deepEqual(standalone,['wasm',{lineCount:3,height:63},['项目进度','75% · React','19.3.1'],'js'])
    assert.deepEqual(issues,[])
    verified.push({width,standalone,issues})
    await page.close()
  }
  await writeFile('build/offline.json',JSON.stringify({browser:browser.version(),page:sha(await readFile('index.html')),module:sha(module),verified},null,2)+'\n')
  console.log('Offline page, module and both numeric binaries verified',verified.map(v=>v.width))
}finally{await browser.close()}
