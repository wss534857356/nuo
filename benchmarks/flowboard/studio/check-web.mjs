// Real browser input, offline, then read back the compositor (OffscreenCanvas).
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const url=new URL('../../../runtime/nuo-renderer/studio/build/index.html',import.meta.url)
const {PNG}=createRequire(import.meta.url)('../../../runtime/node_modules/playwright-core/lib/utilsBundle.js')
const sha=s=>createHash('sha256').update(s).digest('hex')
await mkdir('build',{recursive:true})
const browser=await launch()
const proof={browser:browser.version(),html:sha(await readFile(url)),runs:[]}
const errors=[]
const reference={}
function diff(a,b){
  let d=0,pixels=0
  // Exclude the CSS corner clip of the surrounding window.
  for(let y=0;y<740;y++)for(let x=0;x<1140;x++){
    if((y<20||y>=720)&&(x<20||x>=1120))continue
    const i=(y*1140+x)*4
    d+=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])
    pixels++
  }
  return +(d/(3*pixels)).toFixed(6)
}
for(const name of ['board','document','feed']){
  reference[name]=PNG.sync.read(await readFile('build/native-'+name+'.png')).data
}

try{
  for(const mode of ['webgpu','webgl2']){
    const page=await browser.newPage({viewport:{width:1280,height:820},deviceScaleFactor:1,offline:true})
    page.setDefaultTimeout(6000)
    const run={mode,images:{}}
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    const mouse=page.mouse,keys=page.keyboard
    const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
    const state=async()=>{
      await settle()
      await page.waitForFunction(()=>studio.error||!studio.inspect().animating)
      return page.evaluate(()=>{
        if(studio.error)throw Error(studio.error)
        return studio.inspect().page
      })
    }
    const ready=async()=>{
      await page.waitForFunction(()=>window.studio?.ready||window.studio?.error)
      const info=await page.evaluate(()=>[studio.backend,studio.error,document.querySelectorAll('canvas').length])
      assert.deepEqual(info,[mode,undefined,1])
      await settle()
    }
    await page.goto(url.href+'?mode='+mode)
    await ready()
    const canvas=page.locator('canvas')
    const b=await canvas.boundingBox()
    assert.deepEqual([b.width,b.height],[1140,740])
    const point=(x,y)=>[x+b.x,y+b.y]
    const click=async(x,y)=>{await mouse.click(...point(x,y));return state()}
    const drag=async(x,y,u,v)=>{
      await mouse.move(...point(x,y));await mouse.down()
      await mouse.move(...point(u,v),{steps:5});await mouse.up()
      return state()
    }
    const key=async k=>{await keys.press(k);return state()}
    async function shot(name){
      await mouse.move(1,1)
      await state()
      const path='build/'+mode+'-'+name+'.png'
      const pixels=PNG.sync.read(await canvas.screenshot({path})).data
      if(reference[name]){
        const mean=diff(reference[name],pixels)
        assert.ok(mean<.7,mode+' vs DX12 '+name+' RGB mean '+mean)
        run.images[name]={mean,rgba:sha(pixels)}
      }
      return pixels
    }
    try{
      const start=await state()
      assert.deepEqual([start.visible,start.edges,start.cards],[15,3,200])
      await shot('board')
      await click(330,32);await shot('document')
      await click(440,32);await shot('feed')
      await click(220,32)
      await mouse.dblclick(...point(570,376))
      assert.equal((await state()).editing,true)
      assert.equal(await page.evaluate(()=>document.activeElement.tagName),'TEXTAREA')
      const ime=await page.context().newCDPSession(page)
      await ime.send('Input.imeSetComposition',{text:'fabujihua',selectionStart:8,selectionEnd:8})
      assert.equal((await state()).title,start.title)
      await ime.send('Input.insertText',{text:'发布计划'})
      await ime.detach()
      assert.equal((await key('Enter')).title,'发布计划')
      await mouse.dblclick(...point(570,376));await settle()
      await keys.insertText('取消')
      assert.equal((await key('Escape')).title,'发布计划')
      const moved=await drag(570,376,606,392)
      assert.deepEqual([moved.x,moved.y],[606,392])
      assert.equal((await drag(718,392,930,600)).edges,4)
      await key('Control+z')
      assert.equal((await key('Control+z')).x,570)
      await keys.down('Shift')
      assert.equal((await drag(64,90,714,420)).selected,6)
      await keys.up('Shift')
      assert.equal((await drag(570,376,602,393)).selected,6)
      await key('Control+z')
      assert.equal((await click(804,32)).visible,200)
      await shot('all')
      await mouse.move(...point(560,380))
      const s=(await state()).scale
      await mouse.wheel(0,-120)
      await page.waitForFunction(z=>studio.inspect().page.scale>z,s)
      const doc=await click(330,32)
      const {x,y,text}=doc.blocks[1]
      assert.equal((await drag(x,y,x+68,y)).selection,'这次去东')
      assert.ok((await key('Control+b')).bold)
      assert.ok((await click(942,32)).italic)
      assert.ok((await click(988,32)).highlight)
      await shot('marks')
      const todo=doc.blocks.find(row=>row.kind==='todo'&&!row.done)
      assert.equal((await click(todo.x-24,todo.y)).checked,doc.checked+1)
      await click(x+68,y)
      const blocks=doc.blocks.length
      assert.equal((await key('Enter')).blocks.length,blocks+1)
      assert.equal((await key('Backspace')).blocks[1].text,text)
      await page.evaluate(()=>{
        const clipboardData=new DataTransfer()
        clipboardData.setData('text/plain','潮水\n归来')
        document.activeElement.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}))
      })
      assert.equal((await state()).blocks.length,blocks+1)
      assert.equal((await key('Control+z')).blocks[1].text,text)
      await keys.insertText('沿岸')
      assert.ok((await state()).blocks[1].text.includes('沿岸'))
      run.document=(await state()).checked
      const feed=await click(440,32)
      assert.equal(feed.total,10000)
      assert.ok(feed.visible<=5)
      assert.equal((await click(320,467)).liked,1)
      assert.equal((await click(789,467)).saved,1)
      assert.equal((await click(110,392)).count,1)
      await click(110,188)
      assert.equal((await click(1060,448)).following,1)
      assert.equal((await click(410,467)).thread,0)
      await keys.insertText('下回见！')
      assert.equal((await key('Enter')).reply,'下回见！')
      await shot('thread')
      await key('Escape')
      const bottom=await key('End')
      assert.ok(bottom.first>9900&&bottom.visible<=5)
      run.bottom=[bottom.first,bottom.visible]
      await key('Home')
      assert.equal((await click(1048,32)).view,'compose')
      await keys.insertText('早上的风')
      await key('Shift+Enter')
      await keys.insertText('刚好')
      assert.equal((await key('Enter')).latest,'早上的风\n刚好')
      await shot('posted')
      await page.waitForFunction(()=>!!localStorage.getItem('nuo.studio.1'))
      await page.reload()
      await ready()
      assert.equal((await state()).title,'发布计划')
      const restored=await click(330,32)
      assert.equal(restored.checked,run.document)
      assert.ok(restored.blocks[1].text.includes('沿岸'))
      const saved=await click(440,32)
      assert.deepEqual([saved.latest,saved.liked,saved.saved,saved.following,saved.replies],['早上的风\n刚好',1,1,1,1])
      run.storage=true
      proof.runs.push(run)
      console.log(mode,JSON.stringify(run))
    }catch(e){
      await page.screenshot({path:'build/web-failure.png'})
      console.error(mode,errors,JSON.stringify(await state()).slice(0,390))
      throw e
    }finally{await page.close()}
  }
  assert.deepEqual(errors,[])
  await writeFile('build/web-checks.json',JSON.stringify(proof,null,2)+'\n')
}finally{await browser.close()}
