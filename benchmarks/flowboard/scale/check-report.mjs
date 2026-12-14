import {resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
process.chdir(fileURLToPath(new URL('..',import.meta.url)))
const path = process.argv[2] || 'results/'+new Date().toISOString().slice(0,10)+'-scale'
const b=await chromium.launch({headless:true,...(process.env.PAPER_BROWSER?{executablePath:process.env.PAPER_BROWSER}:{channel:'msedge'})})
try{
 for (const [width,height] of [[1280,900],[390,844]]){
  const p=await b.newPage({offline:true,viewport:{width,height}})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(3000)
  await p.goto(pathToFileURL(resolve(path+'/report.html')).href)
  await p.screenshot({path:'build/report-'+width+'.png'})
  let count=0
  for (const k of ['cards','matrix','stages','diff','lazy','abi','memory']){
    await p.locator('[data-key='+k+']').click()
    for (const type of ['load','size','metric']){
      for (const option of await p.locator('#'+type+' option').evaluateAll(els=>els.map(e=>e.value))){
        await p.locator('#'+type).selectOption(option)
        count++
        const content=await p.locator('#table').innerText()
        assert.ok(content.length>30&&!/NaN|undefined|Infinity/.test(content))
        assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth))
      }
    }
    if(k==='matrix') {
      await p.locator('#load').selectOption('drag')
      await p.locator('#size').selectOption('1000')
      await p.locator('#metric').selectOption('taskMs')
      await p.screenshot({path:'build/report-matrix-'+width+'.png',fullPage:true})
      assert.equal(await p.locator('tbody tr').count(),8)
    }
    assert.ok((await p.locator('#table tbody tr').count())>0)
    assert.deepEqual(errors,[])
  }
  console.log(width,'px ·',count,'filters and all tabs passed')
  await p.close()
 }
}finally{await b.close()}
