// Generate a self-contained, offline slider using the original renderer captures.
import {readFile,writeFile} from 'node:fs/promises'
const folder=new URL('../build/comparison/',import.meta.url)
const names=['nuo-blur','ck-blur','sw-blur','nuo-tint','nuo-plain','sw-plain']
const frames={}
for(const name of names) frames[name]=(await readFile(new URL(name+'.png',folder))).toString('base64')
const template=await readFile(new URL('viewer.html',import.meta.url),'utf8')
const html=template.replace('/* embedded frames */{}',JSON.stringify(frames))
if(template===html) throw Error('Missing screenshot slot')
await writeFile(new URL('comparison.html',folder),html)
