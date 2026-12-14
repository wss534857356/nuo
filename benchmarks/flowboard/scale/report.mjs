import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('..',import.meta.url)))
const path = process.argv[2] || 'results/'+new Date().toISOString().slice(0,10)+'-scale'
const source = await readFile('scale/report.html','utf8')
const data = JSON.parse(await readFile(path+'/metrics.json','utf8'))
const html = source.replace('__BENCH_DATA__',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
await writeFile(path+'/report.html',html)
console.log(path+'/report.html')
