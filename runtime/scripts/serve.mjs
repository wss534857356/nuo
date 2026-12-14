import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve, extname } from 'node:path'

const types = {
  '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.wasm':'application/wasm','.json':'application/json','.txt':'text/plain; charset=utf-8',
  '.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.gif':'image/gif','.jpg':'image/jpeg','.jpeg':'image/jpeg'
}
export function startServer(port = 0, app = 'whiteboard') {
  if(!/^[a-zA-Z0-9_-]+$/.test(app)) throw Error('Expected an app name')
  const base = new URL('../dist/'+app+'/web/',import.meta.url)
  const server = createServer(async (req, res) => {
    const route = req.url.split('?')[0]
    const name = route === '/' ? 'index.html' : route.slice(1)
    const mime=types[extname(name)]
    if (!mime || !/^([\w-]+\/)*[\w.-]+$/.test(name)) return res.writeHead(404).end()
    try {
      const bytes = await readFile(new URL(name,base))
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control':'no-store' })
      res.end(bytes)
    } catch { res.writeHead(404).end('File unavailable. Build the app first.') }
  })
  return new Promise((ok,fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () => {
      const url = 'http://127.0.0.1:' + server.address().port + '/'
      ok({ server, url })
    })
  })
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {url} = await startServer(Number(process.env.PORT || '4173'),process.argv[2])
  console.log(url)
}
