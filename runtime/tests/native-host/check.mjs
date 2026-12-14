// Test data lives outside the immutable native host. The release runs the
// actual V8 bundles and WPF controls off screen using a private storage root.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { cases } from './cases.mjs'

const root = fileURLToPath(new URL('../../',import.meta.url))
const resultDir = join(root,'build/unified/check-windows')
const names = process.argv.length>2 ? process.argv.slice(2) : Object.keys(cases)
const digest = path=>createHash('sha256').update(readFileSync(path)).digest('hex')
const expected = new Map()
for (const name of names) {
  assert.ok(Object.hasOwn(cases,name),'Unknown native test case '+name)
  const app = resolve(root,'dist',name,'windows')
  const output = join(resultDir,name)
  const { steps, verify } = cases[name]
  const scratch = mkdtempSync(join(tmpdir(),'nativeui-check-'))
  const plan = join(scratch,'steps.json')
  const appFile=join(app,'app.js')
  const hashes={}
  for (const file of ['PaperHost.exe','PaperHost.dll','scene.dll','host.js']) {
    hashes[file]=digest(join(app,file))
    if (!expected.has(file)) expected.set(file,hashes[file])
    assert.equal(hashes[file],expected.get(file),file+' changed between apps')
  }
  hashes['app.js']=digest(appFile)
  assert.equal(hashes['app.js'],digest(join(root,'build','unified','apps',name,'app.js')))
  writeFileSync(plan,JSON.stringify(steps))
  const result=spawnSync(join(app,'PaperHost.exe'),['--verify',scratch,plan],
    {windowsHide:true,timeout:90000})
  if (result.error) throw result.error
  if (result.status !== 0) {
    const file=join(scratch,'failure.log')
    if (existsSync(file)) console.error(readFileSync(file,'utf8'))
    throw new Error('Native run failed for '+name+'; see '+scratch)
  }
  const evidence=JSON.parse(readFileSync(join(scratch,'verification.json'),'utf8'))
  try {
    const byName=Object.fromEntries(evidence.states.map(state=>[state.name,state]))
    assert.ok(evidence.silent && evidence.isolated)
    assert.ok(evidence.layoutCalls>0,'no C++ layout calls')
    assert.ok(!byName.first.problem,'initial frame failed')
    verify(byName,evidence)
  } catch(error) {
    console.error('Inspect raw verification at '+scratch)
    throw error
  }
  mkdirSync(output,{recursive:true})
  for (const step of steps) if (step.op==='shot')
    copyFileSync(join(scratch,step.id+'.png'),join(output,step.id+'.png'))
  copyFileSync(plan,join(output,'steps.json'))
  writeFileSync(join(output,'verification.json'),JSON.stringify({...evidence,hashes},null,2)+'\n')
  const first=evidence.states[0]
  const viewport={width:first.width,height:first.height}
  const nodes=Object.entries(first.nodes).map(([testId,n])=>({testId,...n}))
  writeFileSync(join(output,'frame.json'),JSON.stringify({viewport,nodes},null,2)+'\n')
  console.log('PASS '+name+' / '+evidence.layoutCalls+' C++ layouts / '+evidence.events.length+' events / '+output)
}
