import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {extname} from 'node:path'
import {gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'

const types={'.js':'text/javascript','.wasm':'application/wasm','.png':'image/png','.css':'text/css','.html':'text/html; charset=utf-8'}
export async function start(){
  const cache=new Map()
  const files={}
  for(const name of ['paper','rnw']) {
    files[name]={}
    const names=['index.html','host.js','app.js','assets/mark.png']
    if(name==='paper') names.push('scene.wasm','style.css','canvaskit.js','canvaskit.wasm')
    for(const f of names) {
      const bytes=await readFile('build/'+name+'/'+f)
      const body=f.endsWith('.png')?bytes:gzipSync(bytes,{level:6})
      const headers={'content-type':types[extname(f)],'cache-control':'no-store','content-length':body.length}
      if(body!==bytes) headers['content-encoding']='gzip'
      files[name][f]={raw:bytes.length,served:body.length,sha256:createHash('sha256').update(bytes).digest('hex')}
      cache.set('/'+name+'/'+(f==='index.html'?'':f),{body,headers})
    }
  }
  if(files.paper['app.js'].sha256!==files.rnw['app.js'].sha256) throw Error('Different app.js')
  const server=createServer((req,res)=>{
    const file=cache.get(req.url)
    if (!file) return res.writeHead(404).end()
    res.writeHead(200,file.headers).end(file.body)
  })
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
  return {server,files,base:'http://127.0.0.1:'+server.address().port+'/'}
}
