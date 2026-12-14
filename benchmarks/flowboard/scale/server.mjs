import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {resolve,extname,sep} from 'node:path'

const types={'.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf',
  '.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.json':'application/json',
  '.png':'image/png','.css':'text/css','.html':'text/html; charset=utf-8','.ico':'image/x-icon'}
export function start(dir){
  const base=resolve(dir)
  const server=createServer(async(req,res)=>{
    try{
      const url=decodeURIComponent((req.url||'/').split('?')[0])
      const file=resolve(base,url==='/'?'index.html':url.slice(1))
      if(!file.startsWith(base+sep))return res.writeHead(403).end()
      const bytes=await readFile(file)
      res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream',
        'Cache-Control':'no-store','Content-Length':bytes.length}).end(bytes)
    }catch{res.writeHead(404).end()}
  })
  return new Promise((ok,fail)=>{
    server.once('error',fail)
    server.listen(0,'127.0.0.1',()=>ok({server,url:'http://127.0.0.1:'+server.address().port+'/'}))
  })
}
