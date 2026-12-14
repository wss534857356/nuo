import {strict as assert} from 'node:assert'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {launch} from './edge.mjs'

const root=fileURLToPath(new URL('../../',import.meta.url))
const folder=resolve(root,'build/unified/check-web/materials')
await mkdir(folder,{recursive:true})
const digest=b=>createHash('sha256').update(b).digest('hex')
const browser=await launch()
const checks=[]
const artifacts=resolve(root,'dist/materials')
const shape='[data-testid=art]'
const solid=[64,64,89,255]
const stamp=page=>page.locator(shape).evaluate(n=>[n.dataset.session,n.dataset.revision].join('/'))
const settled=page=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
async function visibleDifference(page,a,b) {
  return page.evaluate(async urls=>{
    const frames=[]
    for(const url of urls) {
      const img=new Image()
      img.src='data:image/png;base64,'+url
      await img.decode()
      if(img.width!==640 || img.height!==400) throw Error('Unexpected scene size')
      const canvas=document.createElement('canvas')
      canvas.width=img.width;canvas.height=img.height
      const ctx=canvas.getContext('2d')
      ctx.drawImage(img,0,0)
      frames.push(ctx.getImageData(0,0,img.width,img.height).data)
    }
    const [a,b]=frames
    if(a.length!==b.length) throw Error('Visible bounds changed')
    // Edge can dither the *outer* CSS border-radius even between two
    // captures of an idle page. Account for that separate clip explicitly.
    // Every pixel of the glass and the underlying canvas stays in the test.
    const radius=20*devicePixelRatio
    let changed=0,outerClip=0
    for(let p=0;p<a.length;p+=4) {
      if(a[p]===b[p] && a[p+1]===b[p+1] && a[p+2]===b[p+2]) continue
      const x=p/4%640+.5, y=Math.floor(p/2560)+.5
      const dx=radius-Math.min(x,640-x),dy=radius-Math.min(y,400-y)
      if(dx>0 && dy>0 && Math.abs(Math.hypot(dx,dy)-radius)<2) outerClip++
      else changed++
    }
    return {changed,outerClip}
  },[a.toString('base64'),b.toString('base64')])
}

async function exercise(mode,phone) {
  // At both viewport widths the scene fills exactly 640x400 device pixels.
  // This avoids browser resampling of fractional pixel-art boundaries.
  const width=phone?360:1070,height=phone?615:761,dpr=phone?2:1
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:dpr,offline:true,
    hasTouch:phone,isMobile:phone})
  const name=mode+(phone?'-small':'')
  const id=k=>page.getByTestId(k)
  const shot=key=>page.screenshot({path:resolve(folder,name+'-'+key+'.png'),scale:'css'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  page.setDefaultTimeout(18000)
  const ready=()=>page.locator(shape+' canvas').waitFor({state:'attached'})
  const change=async button=>{
    const before=await stamp(page)
    if(phone) await id(button).tap()
    else await id(button).click()
    await page.waitForFunction(({shape,before})=>{
      const el=document.querySelector(shape)
      return el?.querySelector('canvas') && [el.dataset.session,el.dataset.revision].join('/')!==before
    },{shape,before})
    await settled(page)
  }
  async function pixels() {
    return page.locator(shape+' canvas').evaluate(async c=>{
      const ctx=c.getContext('2d',{willReadFrequently:true})
      const data=ctx.getImageData(0,0,c.width,c.height).data
      const sample=(x,y)=>Array.from(data.slice((y*c.width+x)*4,(y*c.width+x)*4+4))
      const hash=async input=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',input)))
        .map(v=>v.toString(16).padStart(2,'0')).join('')
      const full=await hash(data)
      // Ignore the glass bounds to check for damage leaking out of the clip.
      for(let y=138;y<262;y++) data.fill(0,(y*c.width+162)*4,(y*c.width+478)*4)
      return {width:c.width,height:c.height,full,outside:await hash(data),sky:sample(16,18),
        glyph:[...ctx.getImageData(255,175,1,1).data],panel:[...ctx.getImageData(200,165,1,1).data]}
    })
  }
  try {
    const entry=mode==='worker'?'worker.html':'index.html'
    await page.goto(pathToFileURL(resolve(artifacts,entry)).href)
    await page.locator('#app[data-ready=true][data-render='+mode+']').waitFor()
    await ready()
    await page.evaluate(()=>document.fonts.ready)
    const art=id('art')
    assert.equal(await art.getAttribute('data-backdrop-count'),'1')
    assert.equal(await page.locator('#app canvas').count(),1)
    assert.equal(await page.locator('[data-backdrop=widget]').count(),0)
    const initial=await pixels()
    assert.deepEqual([initial.width,initial.height],[640,400])
    assert.deepEqual(initial.glyph,[255,255,255,255])
    assert.equal(await page.evaluate(()=>!!globalThis.CanvasKitInit),mode==='main')
    await shot('canvas')
    const sceneShot=()=>art.screenshot({scale:'device'})
    const originalPNG=await sceneShot()
    const disabled=await page.addStyleTag({content:'* { backdrop-filter:none !important; -webkit-backdrop-filter:none !important; filter:none !important }'})
    await settled(page)
    assert.deepEqual(await pixels(),initial,'Disabling CSS changed raw scene pixels')
    const screen=await visibleDifference(page,originalPNG,await sceneShot())
    assert.equal(screen.changed,0,'The visible scene changed when disabling CSS filters')
    await disabled.evaluate(el=>el.remove())
    const bySigma={}
    for (const index of [0,1,3,2]) {
      await change('sigma'+index)
      const frame=await pixels()
      assert.equal(frame.outside,initial.outside)
      assert.deepEqual(frame.glyph,initial.glyph)
      bySigma[[4,8,12,20][index]]=frame.full
    }
    assert.equal(new Set(Object.values(bySigma)).size,4)
    assert.equal(bySigma[12],initial.full)
    await change('mode2')
    const tint=await pixels()
    await shot('tint')
    await change('mode3')
    const clear=await pixels()
    assert.equal(await art.getAttribute('data-backdrop-count'),'0')
    assert.equal(new Set([tint.full,clear.full,initial.full]).size,3)
    assert.equal(tint.outside,initial.outside)
    assert.equal(clear.outside,initial.outside)
    await change('mode1')
    await id('mark').locator('canvas').waitFor({state:'attached'})
    const glass=id('glass')
    assert.match(await glass.evaluate(n=>getComputedStyle(n).backdropFilter),/blur\(.+saturate\(1.18\)/)
    assert.deepEqual((await pixels()).sky,initial.sky)
    await shot('widget')
    const splitPNG=await sceneShot()
    const mask=await page.addStyleTag({content:'* {backdrop-filter:none!important; -webkit-backdrop-filter:none!important}'})
    await settled(page)
    const widgetDelta=(await visibleDifference(page,splitPNG,await sceneShot())).changed/(640*400)
    assert(widgetDelta>.03,'Control layer did not use its backdrop: '+widgetDelta)
    await mask.evaluate(el=>el.remove())
    await change('mode0')
    assert.equal((await pixels()).full,initial.full)

    const cdp=await page.context().newCDPSession(page)
    async function prefs(reduce,still){
      await cdp.send('Emulation.setEmulatedMedia',{features:[
        {name:'prefers-reduced-transparency',value:reduce?'reduce':'no-preference'},
        {name:'prefers-reduced-motion',value:still?'reduce':'no-preference'}
      ]})
      await page.waitForFunction(({reduced,solid})=>{
        const ctx=document.querySelector('[data-testid=art] canvas').getContext('2d')
        return ctx.getImageData(200,165,1,1).data.every((x,i)=>x===solid[i])===reduced
      },{reduced:reduce,solid})
    }
    await prefs(true,true)
    assert.deepEqual((await pixels()).panel,solid)
    await shot('solid')
    await prefs(false,false)
    assert.equal((await pixels()).full,initial.full)
    await change('light1')
    const night=await pixels()
    assert.notEqual(night.full,initial.full)
    await shot('night')
    await page.locator('#app').evaluate(n=>{n.scrollTop=0})
    const bar=await id('tools').boundingBox()
    const key=await id('lift').boundingBox()
    const lift=Math.min(100,(await art.boundingBox()).height*.31)
    const beforeLift=await stamp(page)
    // A spring crosses its destination before coming to rest. Wait for the
    // exact final translation and read both members in the same frame.
    const at=dy=>page.waitForFunction(([dy,base,button])=>{
      const bar=document.querySelector('[data-testid=tools]')
      const child=document.querySelector('[data-testid=lift]')
      const expected=dy ? dy+'px' : ''
      const scroll=document.querySelector('#app').scrollTop
      return bar.style.translate===child.style.translate &&
        (dy ? bar.style.translate.endsWith(expected) : !bar.style.translate) &&
        Math.abs(bar.getBoundingClientRect().y+scroll-base-dy)<.02 &&
        Math.abs(child.getBoundingClientRect().y+scroll-button-dy)<.02
    },[dy,bar.y,key.y])
    await id('lift').click()
    await at(-lift)
    const keyAfter=await id('lift').boundingBox()
    assert(Math.abs(keyAfter.y-key.y+lift)<.1)
    assert.equal(await stamp(page),beforeLift,'Unrelated toolbar movement redrew the scene')
    assert.equal(await id('lift').evaluate(n=>{
      const b=n.getBoundingClientRect();return n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
    }),true)
    await shot('lifted')
    await id('lift').click()
    await at(0)
    await id('motion1').click()
    await id('motion1').and(page.locator('[aria-pressed=true]')).waitFor()
    await id('lift').click()
    await at(-lift)
    await prefs(true,true)
    await id('lift').click()
    await at(0)
    await prefs(false,false)
    await change('reset')
    await page.locator('#app').evaluate(n=>{n.scrollTop=0})
    assert.equal((await pixels()).full,initial.full)
    const target=await id('sun').boundingBox()
    const x=target.x+target.width*.58,y=target.y+target.height*.3
    const beforeDrag=await stamp(page)
    if(phone) {
      for(const [type,shift] of [['touchStart',0],['touchMove',-15],['touchMove',-65],['touchEnd',null]])
        await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:shift===null?[]:[{x:x+shift,y}]})
    } else {
      await page.mouse.move(x,y);await page.mouse.down()
      await page.mouse.move(x-120,y,{steps:6});await page.mouse.up()
    }
    await page.waitForFunction(({shape,before})=>{
      const el=document.querySelector(shape)
      return [el.dataset.session,el.dataset.revision].join('/')!==before
    },{shape,before:beforeDrag})
    await settled(page)
    assert.notEqual((await pixels()).full,initial.full)
    await shot('drag')
    if(phone){
      await id('motion0').scrollIntoViewIfNeeded()
      const b=await id('motion0').boundingBox()
      assert(b.y>=0 && b.y+b.height<=height,'Cannot reach the last control')
    }
    assert.equal(await page.locator('.ui-notice').isVisible(),false)
    assert.deepEqual(errors,[])
    const result={mode,width,height,dpr,initial,bySigma,clear:clear.full,tint:tint.full,night:night.full,
      screen,widgetDelta,lift,controlHit:true,reducedTransparency:true}
    console.log(name,'PASS',initial.full.slice(0,16),'lift',lift)
    return result
  } catch(e) {
    await shot('failure').catch(()=>{})
    console.error(name, errors, await page.locator('body').innerText().catch(()=>''), await page.locator(shape).getAttribute('data-revision',{timeout:500}).catch(()=>null))
    throw e
  } finally { await page.close() }
}
try {
  for(const phone of [false,true]) {
    const a=await exercise('main',phone)
    const b=await exercise('worker',phone)
    for(const key of ['initial','bySigma','clear','tint','night']) assert.deepEqual(a[key],b[key],key)
    checks.push(a,b)
  }
  const appJS=digest(await readFile(resolve(artifacts,'web/app.js')))
  await writeFile(resolve(folder,'verification.json'),JSON.stringify({browser:browser.version(),appJS,checks},null,2)+'\n')
} finally{await browser.close()}
