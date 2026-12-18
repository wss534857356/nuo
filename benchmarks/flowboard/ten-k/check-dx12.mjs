// Compare actual native captures byte-for-byte; never mix capture with timing.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const hash=async file=>createHash('sha256').update(await readFile(file)).digest('hex')
const frames=['original','filter','frosted','liquid','moved','separate','merged','cleared']
await mkdir('build',{recursive:true})
async function capture(name,policy,original=false){
  const exe=resolve('build',name+'.exe')
  const dir=await mkdtemp(resolve('build',name+'-frames-'))
  const data=JSON.parse(execFileSync(exe,['--check',dir],{windowsHide:true,encoding:'utf8',timeout:60000,
    env:{...process.env,NUO_DX12_PROFILE:policy,NUO_DX12_TRACE:'0'}}))
  assert.equal(data.backend,'Dx12')
  assert.ok(data.cleared&&data.moved.restored)
  const names=original?frames:[...frames,'recreated','first-asset']
  const hashes={}
  for(const id of names)hashes[id]=await hash(resolve(dir,id+'.bmp'))
  assert.equal(hashes.cleared,hashes.original)
  if(!original){
    assert.equal(hashes.liquid,hashes.recreated)
    assert.equal(data.firstAsset.afterBytes,8*1024*1024)
    assert.equal(data.firstAsset.beforeBytes,policy==='legacy'?8*1024*1024:4)
    assert.equal(data.firstAsset.texelsChecked,4)
  }
  return {binary:await hash(exe),hashes}
}
const normal=await capture('nuo-materials','default')
const legacy=await capture('nuo-dx12-probe','legacy')
assert.deepEqual(legacy.hashes,normal.hashes)
const report={normal,legacy}
if(existsSync('build/materials-baseline.exe')){
  const baseline=await capture('materials-baseline','legacy',true)
  for(const id of frames)assert.equal(normal.hashes[id],baseline.hashes[id],id)
  report.baseline=baseline
}
await writeFile('build/dx12-pixels.json',JSON.stringify(report,null,2)+'\n')
console.log('Identical BMPs: 10 legacy policy vs production,',report.baseline?8:0,'prior build vs production')
