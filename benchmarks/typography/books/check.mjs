import {fileURLToPath} from 'node:url'
import {readFile,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'
import {sha,corpus,dir} from './source.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const file=new URL('../../../runtime/dist/shakespeare.html',import.meta.url)
const {meta,blocks}=await corpus()
const book=meta.chapters.find(c=>c.name.includes('HAMLET'))
const browser=await launch()
const reports=[]
try {
  for (const [width,height] of [[1280,880],[390,844],[320,650]]){
    const errors=[]
    const p=await browser.newPage({viewport:{width,height},offline:true})
    p.setDefaultTimeout(10000)
    // Parsing the embedded complete text can exceed the action timeout on a cold disk.
    p.setDefaultNavigationTimeout(45000)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    await p.goto(file.href)
    await p.waitForSelector('html[data-ready=true]')
    assert.match(await p.title(),/Nuo/)
    assert.equal(await p.locator('.brand b').textContent(),'Nuo')
    assert.equal(await p.locator('#chapter option').count(),meta.chapters.length)
    assert.equal(await p.locator('#reports tbody tr').count(),22)
    assert.equal(await p.locator('#blocks').textContent(),'1,863')
    assert.match(await p.locator('#single').textContent(),/MiB/)
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(width===1280){
      const digests=await p.evaluate(async()=>{
        const hash=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),c=>c.toString(16).padStart(2,'0')).join('')
        return [await hash(new TextEncoder().encode(bookBlocks.join('\n'))),await hash(await (await fetch(document.getElementById('source').href)).arrayBuffer())]
      })
      assert.deepEqual(digests,[meta.bodySHA256,meta.sha256])
    }
    const body=p.locator('#pageBody')
    const wait=async(index,engine)=>p.waitForFunction(([i,id])=>{
      const b=document.querySelector('#pageBody')
      return +b.dataset.index===i && b.dataset.engineId===id && document.querySelector('#sheet').getAttribute('aria-busy')==='false'
    },[index,engine])
    const lines=()=>body.locator('[data-line]').allTextContents()
    await wait(0,'pretext')
    const first=await lines()
    assert.equal(first[0],meta.chapters[0].name)
    assert.ok(first.includes(''))
    await p.selectOption('#chapter',String(book.index))
    await wait(book.index,'pretext')
    for(const id of ['ptx1','pretext','wasm']){
      await p.click('[data-engine='+id+']')
      await wait(book.index,id)
      const output=await lines()
      const visible=output.join('').replace(/\s/g,'')
      assert.equal(visible===blocks[book.index].replace(/\s/g,''),true)
      assert.equal(output.length,Number(await p.locator('#lineCount').textContent()))
      if(id==='wasm')assert.equal(await p.locator('#path').textContent(),'C++ / Wasm')
    }
    await p.locator('#width').evaluate(el=>{el.value='320';el.dispatchEvent(new Event('change'))})
    await p.waitForFunction(()=>document.querySelector('#pageBody').dataset.width===document.querySelector('#width').value)
    await p.click('#larger')
    await wait(book.index,'wasm')
    await p.click('#next')
    await wait(book.index+1,'wasm')
    await p.click('#prev')
    await wait(book.index,'wasm')
    await p.click('[data-jump="100"]')
    await wait(blocks.length-1,'wasm')
    const last=await lines()
    assert.equal(last.at(-1),'FINIS')
    assert.equal(await p.locator('#next').isDisabled(),true)
    await p.locator('#blockNumber').fill('18')
    await p.locator('#blockNumber').press('Enter')
    await wait(17,'wasm')
    if(width===1280) {
      const examples=await p.locator('#examples button').all()
      assert.equal(examples.length,2)
      for(const button of examples) {
        await button.click()
        await p.waitForFunction(()=>document.querySelector('#sheet').getAttribute('aria-busy')==='false' &&
          document.querySelector('#pageBody .probe') && document.querySelector('#pageBody').dataset.width==='320')
        const info=await p.evaluate(()=>{
          const page=document.querySelector('#pageBody')
          const original=bookResults.replay.find(r=>r.block===+page.dataset.index+1&&r.engine===page.dataset.engineId)
          return [page.children.length,original.webLines,page.children[original.line-1].classList.contains('probe')]
        })
        assert.equal(info[0],info[1])
        assert.ok(info[2])
      }
    }
    assert.equal(await p.locator('#message').isVisible(),false)
    assert.deepEqual(errors,[])
    reports.push({width,height,first:first.length,last:last.length,errors})
    await p.close()
  }
  const result={edge:browser.version(),reader:sha(await readFile(file)),body:meta.bodySHA256,reports}
  console.log(result)
  await writeFile(dir+'offline.json',JSON.stringify(result,null,2)+'\n')
}finally{await browser.close()}
