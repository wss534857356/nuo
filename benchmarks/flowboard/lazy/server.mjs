import {createServer} from 'node:http'
import {readFile,readdir} from 'node:fs/promises'
import {join,extname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

export const dir=fileURLToPath(new URL('.',import.meta.url))
export const sha256=b=>createHash('sha256').update(b).digest('hex')
export const candidate=app=>join(dir,'../build/lazy-candidate',app)
const types={'.js':'text/javascript','.wasm':'application/wasm','.png':'image/png','.css':'text/css','.html':'text/html; charset=utf-8'}
export async function start(extra=[],frozen=false){
  const files={}, contents=new Map()
  const names={eager:join(dir,'../build/lazy-baseline-20261214/web'),lazy:join(candidate('flowboard'),'web')}
  if(frozen)names.lazy=join(dir,'../build/lazy-replay/web')
  for(const app of extra)names[app]=join(candidate(app),'web')
  for(const [target,root] of Object.entries(names)){
    files[target]={}
    for(const name of ['index.html','host.js','app.js','style.css','scene.wasm','canvaskit.js','canvaskit.wasm',
      ...(await readdir(join(root,'assets'))).map(n=>'assets/'+n)]){
      const raw=await readFile(join(root,name))
      const body=name.endsWith('.png')?raw:gzipSync(raw,{level:6})
      const headers={'Content-Type':types[extname(name)],'Content-Length':body.length,'Cache-Control':'no-store'}
      if(body!==raw)headers['Content-Encoding']='gzip'
      files[target][name]={raw:raw.length,served:body.length,sha256:sha256(raw)}
      contents.set('/'+target+'/'+(name==='index.html'?'':name),{headers,body})
    }
  }
  const manifest=JSON.parse(await readFile(join(dir,'fixtures/baseline.json')))
  for(const [name,info] of Object.entries(files.eager)){
    assert.equal(info.sha256,manifest.files[name].sha256)
    if(name!=='index.html'&&name!=='host.js')assert.equal(info.sha256,files.lazy[name].sha256,name)
  }
  const server=createServer((req,res)=>{
    const file=contents.get(req.url)
    if(!file)return res.writeHead(404).end()
    res.writeHead(200,file.headers).end(file.body)
  })
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
  return {server,files,base:'http://127.0.0.1:'+server.address().port+'/'}
}
