// Test actual native and browser hosts against the bundled offline clips.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {launch} from '../../../runtime/tests/browser-host/edge.mjs'

const output=new URL('build/',import.meta.url)
mkdirSync(output,{recursive:true})
const root=new URL('../../../runtime/nuo-renderer/studio/build/',import.meta.url)
const tick=dt=>({event:[],dt,reduced:true})
const events=[['tab',3],tick(500),['key',' '],tick(800),['down',396,581],['up',396,581],
  ['key',' '],tick(3100),['blur'],tick(500),['down',200,32],['tab',3]]
const child=spawnSync(fileURLToPath(new URL('nuo-studio.exe',root)),['--probe'],{
  input:events.map(e=>JSON.stringify(e)).join('\n')+'\nquit\n',windowsHide:true,encoding:'utf8',timeout:30000,
})
assert.equal(child.status,0,child.stderr)
const [,first,play,,paused,,seek,,next,,blur,board,back]=child.stdout.trim().split('\n').map(s=>JSON.parse(s))
assert.equal(first.backend,'Dx12')
assert.equal(play.page.frame,9)
assert.equal(paused.page.frame,9)
assert.equal(seek.page.frame,54)
assert.equal(next.page.clip,1)
assert.equal(blur.page.playing,false)
assert.equal(board.tab,0)
assert.equal(back.page.playing,false)
console.log('DX12 playback, pause, seek, advance, blur and tab switch passed')

const browser=await launch()
try{
  for(const mode of ['webgpu','webgl2']){
    const page=await browser.newPage({offline:true,viewport:{width:1280,height:820},reducedMotion:'reduce'})
    page.setDefaultTimeout(10000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await page.goto(root.href+'index.html?temporary&tab=video&mode='+mode)
    await page.waitForFunction(()=>window.studio?.ready||window.studio?.error)
    assert.equal(await page.evaluate(()=>studio.error||studio.backend),mode)
    const state=()=>page.evaluate(()=>studio.inspect())
    const wait=()=>page.waitForFunction(()=>!studio.inspect().animating)
    const canvas=page.locator('canvas')
    const box=await canvas.boundingBox()
    const point=(x,y)=>[box.x+x*box.width/1140,box.y+y*box.height/740]
    const click=(x,y)=>page.mouse.click(...point(x,y))
    await page.waitForFunction(()=>studio.inspect().page.time>0.3)
    await click(396,651)
    await wait()
    const at=(await state()).page
    assert.ok(!at.playing)
    const [x,y]=point(60,140)
    const frame=()=>page.screenshot({clip:{x,y,width:560,height:340}})
    const before=await frame()
    assert.equal((await state()).page.frame,at.frame)
    await page.mouse.move(...point(60,581))
    await page.mouse.down()
    await page.mouse.move(...point(396,581))
    await page.mouse.up()
    await wait()
    assert.ok(Math.abs((await state()).page.time-3)<0.03)
    assert.ok(!before.equals(await frame()),'the video pixels should change on seek')
    if(mode==='webgpu')await canvas.screenshot({path:fileURLToPath(new URL('video.png',output))})
    await click(698,651)
    assert.equal((await state()).page.speed,1.5)
    await page.keyboard.press('Space')
    await page.waitForFunction(()=>studio.inspect().page.clip===1)
    await click(900,444)
    assert.equal((await state()).page.clip,2)
    await page.keyboard.press('ArrowUp')
    assert.equal((await state()).page.clip,1)
    await page.keyboard.press('Space')
    await wait()
    // Warm the digits and sample all parts of a clip twice.
    const pass=async()=>{
      for(let i=0;i<=12;i++){await click(59+i*56,581);await wait()}
      return (await state()).resources.atlasEntries
    }
    const entries=await pass()
    assert.equal(await pass(),entries)
    await click(196,32)
    assert.equal((await state()).tab,0)
    await click(490,32)
    assert.equal((await state()).page.playing,false)
    assert.deepEqual(errors,[])
    console.log(mode,'offline video checks passed, stable atlas entries',entries)
    await page.close()
  }
} finally {await browser.close()}
