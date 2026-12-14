import { readFile,writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { strict as assert } from 'node:assert'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const dist='../../../runtime/dist/'
const read=p=>readFile(p,'utf8')
// Reuse the production host, resources, version and third-party notices.
// Only the business script and the instrument panel outside #app change.
const page=await read(dist+'whiteboard/index.html')
const app=(await read(dist+'whiteboard/web/app.js')).replace(/<\/script/gi,'<\\/script')
assert.equal(page.split(app).length,2,'Rebuild the whiteboard before creating the lab')
const panel=await read('panel.html')
const demo=await read('scene.js')
await writeFile(dist+'scene-lab.html',page.replace(app,()=>demo).replace('<main id="app"></main>',()=>panel))
