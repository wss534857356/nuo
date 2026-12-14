import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { access, mkdir, mkdtemp, readFile, writeFile, unlink, rmdir } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const exec=promisify(execFile)
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const build=join(root,'build')
const runner=join(build,'windows/bin/PaperHost.exe')
const port=join(build,'port/pretext.dll')
const work=join(build,'windows/runs')

/** Isolated, one process per run. Config + return value cross via UTF-8 files.
 * The suite itself runs inside the release-mode WPF host's ClearScript V8. */
export async function runSuiteFile(config, suite) {
  const json=JSON.stringify(config)
  if (typeof json!=='string') throw TypeError('Expected a JSON-serializable config')
  await Promise.all([access(runner),access(suite)])
  const timeout=Number(process.env.NATIVEUI_BENCH_TIMEOUT_MS??180000)
  if (!Number.isInteger(timeout)||timeout<=0) throw RangeError('Expected positive NATIVEUI_BENCH_TIMEOUT_MS')
  await mkdir(work,{recursive:true})
  const dir=await mkdtemp(join(work,'job-'))
  const input=join(dir,'config.json'), output=join(dir,'result.json')
  await writeFile(input,json,'utf8')
  let result
  try {
    await exec(runner,[resolve(suite),input,output,port],{cwd:dir,windowsHide:true,timeout})
    result=JSON.parse(await readFile(output,'utf8'))
  } catch(cause) {
    const log=await readFile(output+'.log','utf8').catch(()=>null)
    const reason=cause.killed?'Timeout after '+timeout+' ms':log||cause.message
    throw new Error('WPF benchmark failed. '+reason+'\nArtifacts: '+dir,{cause})
  }
  // Remove only this call's own transient files. On error keep the diagnostic pair.
  await Promise.all([unlink(input),unlink(output)])
  await rmdir(dir)
  return result
}

export async function runWindows(config) {
  return runSuiteFile(config,join(build,'suite.js'))
}
