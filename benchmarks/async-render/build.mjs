import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { business } from './transition-app.mjs'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const dist = '../../runtime/dist/counter/'
const text = name => readFile(name, 'utf8')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const escapeScript = code => code.replace(/<\/script/gi, '<\\/script')
const palette = await text('palette.js')
const app = '(() => {\n' + palette + '\n' + await text('app.js') + '\n})()'
const host = await text(dist+'web/host.js')
const original = await text(dist+'index.html')
const entry = '<script data-nuo-entry>' + escapeScript(host) + '</script>'
const previous = '<script type="application/octet-stream" data-module="app.js">' +
  escapeScript(await text(dist+'web/app.js')) + '</script>'
assert.ok(original.includes(entry) && original.includes(previous),
  'Build runtime/dist/counter with the Worker-capable production host before building the experiment')
const template = original.replace(previous, () =>
  '<script type="application/octet-stream" data-module="app.js">' + escapeScript(app) + '</script>')
  .replace('<script data-nuo-entry>', '<script data-nuo-entry="__THREAD__">')
const manifest = {app:digest(app), host:digest(host)}
for (const name of ['scene.wasm','canvaskit.wasm','canvaskit.js']) {
  const bytes=await readFile(dist+'web/'+name)
  manifest[name]=digest(bytes)
  assert.ok(template.includes(name.endsWith('.wasm')?bytes.toString('base64'):escapeScript(bytes.toString())))
}
const logic = palette + '\n' + await text('monitor.js')
const css = await text('style.css')
const payload = JSON.stringify({template,manifest}).replaceAll('<','\\u003c')
const html = (await text('page.html')).replace('/* STYLE */',()=>css)
  .replace('/* LOGIC */',()=>escapeScript(logic)).replace('__TEMPLATE__',()=>payload)
await mkdir('build',{recursive:true})
await writeFile('build/app.js',app)
await writeFile('build/index.html',html)
await writeFile('build/manifest.json',JSON.stringify(manifest,null,2)+'\n')
const priorityApp='('+business.toString()+')()'
const priorityFrame=original.replace(previous,()=>'<script type="application/octet-stream" data-module="app.js">'+
  escapeScript(priorityApp)+'</script>').replace('<script data-nuo-entry>','<script data-nuo-entry="worker">')
const priorityPage=(await text('priority.html')).replace('__FRAME__',()=>JSON.stringify(priorityFrame).replaceAll('<','\\u003c'))
await writeFile('build/transition.html',priorityPage)
console.log('Self-contained build/index.html',Buffer.byteLength(html),'bytes',manifest)
