import { runSuiteFile } from './run.mjs'
import { writeFile, access } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { strict as assert } from 'node:assert'

const here=dirname(fileURLToPath(import.meta.url))
const port=await access(resolve(here,'../build/port/pretext.dll')).then(()=>true,()=>false)
const config={text:'中文 + emoji 🫖',port}
const result=await runSuiteFile(config,resolve(here,'smoke.js'))
assert.deepEqual(result.config,config)
await writeFile(resolve(here,'../build/windows/preflight.json'),JSON.stringify(result,null,2)+'\n')
console.log(JSON.stringify(result,null,2))
