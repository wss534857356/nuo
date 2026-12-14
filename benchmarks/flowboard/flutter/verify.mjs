// Functional check only. Never compare timings from this script to benchmark results.
import { strict as assert } from 'node:assert'
import { createServer } from 'node:http'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const base=fileURLToPath(new URL('../', import.meta.url))
const results=resolve(base,'.tools','flutter-check')
await mkdir(results,{recursive:true})
const types={'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm',
  '.html':'text/html; charset=utf-8','.json':'application/json','.ttf':'font/ttf',
  '.woff2':'font/woff2','.png':'image/png'}
const launch = process.env.PAPER_BROWSER ? {executablePath:process.env.PAPER_BROWSER} : {channel:'msedge'}
const browser=await chromium.launch({...launch,headless:true})
const kinds=process.argv.length>2?process.argv.slice(2):['ck','sw']
const output={}
try {
  for (const kind of kinds) {
    assert.ok(['ck','sw'].includes(kind))
    const dir=resolve(base,'build','flutter-'+kind)
    const server=createServer(async(req,res)=>{
      try {
        const path=new URL(req.url,'http://localhost/').pathname
        const local=resolve(dir,path==='/'?'index.html':decodeURIComponent(path.slice(1)))
        if (!local.startsWith(dir+sep)) throw Error('bad path')
        const data=await readFile(local)
        res.writeHead(200,{'content-type':types[extname(local)]||'application/octet-stream',
          'content-length':data.byteLength,'cache-control':'no-store'}).end(data)
      } catch { res.writeHead(404).end() }
    })
    await new Promise((ok,reject)=>server.once('error',reject).listen(0,'127.0.0.1',ok))
    const origin='http://127.0.0.1:'+server.address().port
    const ctx=await browser.newContext({viewport:{width:1000,height:600}, deviceScaleFactor:1})
    const p=await ctx.newPage()
    const requests=[], failures=[], consoleLog=[]
    try {
      await p.route('**/*',route=>{
        if (route.request().url().startsWith(origin+'/')) return route.continue()
        failures.push('Remote URL: '+route.request().url())
        return route.abort()
      })
      p.on('response',r=>{
        requests.push(r.url().replace(origin,''))
        if (!r.ok()) failures.push(r.url()+' '+r.status())
      })
      p.on('pageerror',e=>failures.push(e.message))
      p.on('console',m=>{if(m.type()==='error'||m.type()==='warning')consoleLog.push(m.text().slice(0,500))})
      await p.goto(origin+'/')
      await p.waitForFunction(()=>typeof globalThis.renderBench==='function',null,{timeout:30000})
      const env=await p.evaluate(()=>({
        width:innerWidth,height:innerHeight,dpr:devicePixelRatio,isolated:crossOriginIsolated,
        skwasm:!!window._flutter_skwasmInstance?.wasmExports,canvaskit:!!window.flutterCanvasKit
      }))
      assert.deepEqual([env.width,env.height,env.dpr,env.isolated],[1000,600,1,false])
      assert.deepEqual([env.skwasm,env.canvaskit],[kind==='sw',kind==='ck'])
      const loaded=requests.join(' ')
      if (kind==='sw') {
        assert.match(loaded,/\/main\.dart\.wasm\b/)
        assert.match(loaded,/\/skwasm[\w-]*\.wasm\b/)
        assert.doesNotMatch(loaded,/\/(?:main\.dart\.js|canvaskit\.wasm)\b/)
      } else {
        assert.match(loaded,/\/main\.dart\.js\b/)
        assert.match(loaded,/\/canvaskit\.wasm\b/)
        assert.doesNotMatch(loaded,/\/(?:main\.dart\.wasm|skwasm[\w-]*\.wasm)\b/)
      }
      const probes=[
        {type:0,count:10000,points:[[2,1,'317968'],[12,1,'f29c48'],[22,1,'6375ca'],[32,1,'cf4855'],[8,1,'ffffff']]},
        {type:1,count:5000,points:[[80,50,'317968'],[69,40,'ffffff'],[500,500,'ffffff']]},
        {type:2,count:1,points:[[99,99,'ffffff'],[100,100,'cf4855'],[115,115,'cf4855'],[116,116,'ffffff']]},
        {type:3,count:10000,points:[[2,1,'317968'],[12,1,'f29c48'],[8,1,'ffffff']]},
        {type:0,count:0,points:[[2,1,'ffffff'],[112,112,'ffffff']]}
      ]
      for (const [seq,probe] of probes.entries()) {
        const calls=await p.evaluate(async({type,count,seq})=>{
          const input=new Int32Array(count*5)
          for(let i=0;i<count;i++) input.set(
            type===1?[70,40+i%450,330,40+i%450,3]:type===2?[0,0,16,16,3]:
              [(i%100)*10,Math.floor(i/100)*6,6,3,i%4],i*5)
          const replies=window.replies??=[]
          await new Promise((ok,reject)=>{
            const timer=setTimeout(()=>reject(Error('Frame callback missing for seq='+seq)),12000)
            window.__benchDone=n=>{
              replies.push(n)
              if(n===seq){clearTimeout(timer);ok()}
            }
            window.renderBench(seq,type,100,input)
          })
          await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))
          return replies.slice()
        },{...probe,seq})
        assert.deepEqual(calls,Array.from({length:seq+1},(_,i)=>i))
        const shot=await p.screenshot({path:resolve(results,kind+'-'+seq+'.png')})
        const colors=await p.evaluate(async({image,points})=>{
          const blob=new Blob([Uint8Array.from(atob(image),c=>c.charCodeAt(0))],{type:'image/png'})
          const bitmap=await createImageBitmap(blob)
          const context=new OffscreenCanvas(1000,600).getContext('2d')
          context.drawImage(bitmap,0,0)
          bitmap.close()
          return points.map(([x,y])=>[...context.getImageData(x,y,1,1).data.slice(0,3)]
            .map(c=>c.toString(16).padStart(2,'0')).join(''))
        },{image:shot.toString('base64'),points:probe.points})
        assert.deepEqual(colors,probe.points.map(point=>point[2]),'pixel mismatch on '+kind+' seq='+seq)
      }
      assert.deepEqual(failures,[])
      output[kind]={browser:browser.version(),env,requests,failures,consoleLog,probes}
      console.log(kind,'PASS',JSON.stringify({env,requests,checks:probes.length}))
    } catch(error) {
      console.error(kind,{requests,failures,consoleLog})
      throw error
    } finally {
      await ctx.close()
      server.close()
      server.closeAllConnections()
    }
  }
} finally {
  await browser.close()
  await writeFile(resolve(results,'verification.json'),JSON.stringify(output,null,2))
}
