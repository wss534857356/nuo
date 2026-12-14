// Reuse a SINGLE cleanly extracted executable and web shell for all
// application archives. None of these runs invokes a native compiler or bundler.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { cases } from '../native-host/cases.mjs'
import { launch } from '../browser-host/edge.mjs'

const base=mkdtempSync(join(tmpdir(),'Nuo 验收 '))
const target=join(base,'Windows'), web=join(base,'Web')
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const extract=(zip,path)=>{
  mkdirSync(path,{recursive:true})
  execFileSync('tar.exe',['-xf',resolve(zip),'-C',path],{windowsHide:true})
}
extract('dist/counter/windows-x64.zip',target)
extract('dist/counter/web.zip',web)
const expected=JSON.parse(readFileSync('build/unified/parity.json','utf8'))
const browser=await launch()
const results=[]
try {
  for (const app of ['counter','pomodoro','whiteboard','flowboard','typography','materials']) {
    const folder='dist/'+app
    for(const s of readFileSync(folder+'/SHA256SUMS.txt','ascii').trim().split(/\r?\n/)){
      const [checksum,f]=s.split('  ')
      assert.equal(hash(folder+'/'+f),checksum)
    }
    const binaries=execFileSync('tar.exe',['-tf',folder+'/windows-x64.zip'],{windowsHide:true,encoding:'utf8'}).split(/\r?\n/)
    for (const extension of ['exe','dll','runtimeconfig.json','deps.json'])
      assert.ok(binaries.includes('NuoHost.'+extension),app+' incomplete Nuo host')
    assert.ok(!binaries.some(f=>/^PaperHost\./i.test(f)),app+' includes old host files')
    const zip=folder+'/application.zip'
    // Only app.js, app.json and application assets may change.
    for(const file of execFileSync('tar.exe',['-tf',zip],{windowsHide:true,encoding:'utf8'}).trim().split(/\r?\n/)){
      assert.ok(/^(app\.(js|json)|assets\/[\w./-]+)$/.test(file)&&!file.includes('..'))
    }
    extract(zip,target)
    extract(zip,web)
    for (const [file,h] of Object.entries(expected.common)){
      const [type,name]=file.split('/')
      assert.equal(hash(join(type==='web'?web:target,name)),h)
    }
    assert.equal(hash(join(web,'app.js')),expected.apps[app].appJS)
    assert.equal(hash(join(target,'app.js')),expected.apps[app].appJS)
    const bundle=readFileSync(join(web,'app.js'),'utf8')
    assert.match(bundle,/globalThis\.Nuo\.start\(/)
    assert.doesNotMatch(bundle,/globalThis\.Paper\b/)
    const report=join(base,app)
    mkdirSync(report)
    const plan=join(report,'steps.json')
    writeFileSync(plan,JSON.stringify(cases[app].steps))
    try{
      execFileSync(join(target,'NuoHost.exe'),['--verify',report,plan],
        {cwd:target,timeout:90000,windowsHide:true})
    }catch(e){
      const file=join(report,'failure.log')
      if(existsSync(file)) console.error(readFileSync(file,'utf8'))
      throw e
    }
    const proof=JSON.parse(readFileSync(join(report,'verification.json'),'utf8'))
    const states=Object.fromEntries(proof.states.map(s=>[s.name,s]))
    assert.ok(proof.isolated&&proof.silent)
    cases[app].verify(states,proof)

    const page=await browser.newPage({viewport:{width:1000,height:760}})
    page.setDefaultTimeout(8000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.context().route('**/*',route=>{
      const url = new URL(route.request().url())
      if (url.origin!=='https://nuo.test' || url.pathname.includes('..')) return route.abort()
      const file=join(web,url.pathname.slice(1)||'index.html')
      return existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404})
    })
    await page.goto('https://nuo.test/')
    assert.ok(await page.evaluate(()=>!!globalThis.Nuo && globalThis.Nuo===globalThis.Paper))
    if (app==='flowboard') {
      const mid = async name => {
        const b=await page.getByTestId(name).boundingBox()
        return [b.x+b.width/2,b.y+b.height/2]
      }
      const target = await mid('card-e')
      await page.mouse.move(...await mid('port-c-r'))
      await page.mouse.down()
      await page.mouse.move(...target,{steps:4})
      await page.mouse.up()
      await page.getByTestId('edge-c-e').waitFor()
    }
    const [button,probe,value] = app==='materials'?['mode1','mark','']:
      app==='flowboard'?['undo','hint','拖动卡片']:app==='counter'?['plus','count','1']:
      app==='typography'?['trim','passage','']:app==='pomodoro'?['primary','primary','暂停']:['toggle','side-board','']
    await page.getByTestId(button).click()
    if(app==='flowboard') await page.getByTestId('edge-c-e').waitFor({state:'detached'})
    if(app==='typography') assert.equal(await page.getByTestId(probe).getAttribute('data-truncated'),'true')
    else if(value) await page.getByTestId(probe).getByText(value,{exact:true}).or(
      page.getByTestId(probe).filter({hasText:value})).first().waitFor()
    else await page.getByTestId(probe).locator('canvas').waitFor()
    // The Worker entry must work after swapping only application.zip. Verify
    // the archive itself rather than borrowing a script from the build tree.
    await page.goto('https://nuo.test/worker.html')
    await page.locator('#app[data-ready=true][data-render=worker]').waitFor()
    if(app==='whiteboard'||app==='pomodoro')
      await page.locator('[data-kind=scene] canvas').first().waitFor()
    if(app==='materials'){
      await page.locator('[data-testid=art][data-backdrop-count="1"] canvas').waitFor()
      await page.getByTestId('mode3').click()
      await page.locator('[data-testid=art][data-backdrop-count="0"] canvas').waitFor()
    }
    if(app==='counter'){
      await page.getByTestId('plus').click()
      await page.getByTestId('count').getByText('1',{exact:true}).waitFor()
    }
    assert.ok(await page.evaluate(()=>!globalThis.Nuo && !globalThis.CanvasKitInit))
    assert.deepEqual(errors,[])
    results.push({app,appJS:hash(join(target,'app.js')),windowsEvents:proof.events.length,webAction:button,errors})
    console.log('Reused the extracted hosts with',app)
    await page.close()
  }
  writeFileSync('build/unified/release.json',JSON.stringify(results,null,2)+'\n')
}finally{await browser.close()}
