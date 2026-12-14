import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { layoutWithLines } from '@chenglou/pretext'
import { compileLines, resetBridge } from './index.js'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const requireRuntime = createRequire(new URL('../../../runtime/package.json', import.meta.url))
const { chromium } = requireRuntime('playwright-core')
const sweep = JSON.parse(readFileSync('../../../docs/text-sweep.json', 'utf8'))
const binary = readFileSync('../build/port/pretext.wasm')
const bundle = await build({
  stdin:{resolveDir:process.cwd(),contents:`
    import * as pretext from '@chenglou/pretext'
    import * as port from './index.js'
    globalThis.check = { pretext, port }
  `},
  format:'iife', bundle:true, write:false, target:'es2022', platform:'browser',
})
const executablePath = process.env.NUO_BROWSER || process.env.PAPER_BROWSER
const browser = await chromium.launch({headless:true, ...(executablePath ?
  {executablePath} : {channel:'msedge'})})
let browserResult
try {
  const page = await browser.newPage({offline:true})
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  browserResult = await page.evaluate(async ({sweep,binary}) => {
    const { pretext:p, port } = window.check
    const module = await WebAssembly.instantiate(Uint8Array.from(atob(binary), c=>c.charCodeAt(0)))
    const api = module.instance.exports
    p.setLocale('zh-CN')
    const font = '400 16px "Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif'
    const corpus = [...sweep.texts,
      '', ' ', 'a b\u200bc\u200bdef', '\u200b\u200bA\u200bB',
      'Today, over 20,000 users tested the quick brown fox.',
      '「明日は」あいうえお、カナ。　日本語（例）と中文标点。',
      '跨端排版《测试》，今天：进度 75% · React 19.3.1。',
      '👩🏾‍💻 👨‍👩‍👧‍👧 🤝🏽 👋🏽 🇯🇵 e\u0301 café',
      'supercalifragilisticexpialidocious'.repeat(5),
      'this-is-one-long-hyphenated-word-and-then-some',
      'A mixed article. 中文，加载中…… React 19.3.1 '.repeat(100),
    ]
    const prepared=[], rejected=[], common=sweep.texts.length
    let checks=0, commonChecks=0, lineCount=0
    for(let i=0;i<corpus.length;i++) {
      const handle=p.prepareWithSegments(corpus[i],font)
      const line=port.compileLines(handle,api)
      if(!line) throw Error('Unexpected fallback in corpus '+i+' simple='+handle.simpleLineWalkFastPath)
      const widths=new Set()
      if(i<common) for(let j=sweep.widths[0];j<=sweep.widths[1];++j)widths.add(j)
      else for(const w of [-4,0,.001,.5,1,6,15.25,26,60,81,126.75,320,960,Infinity,NaN])widths.add(w)
      if(i>=common && corpus[i].length<500) {
        let start=0
        for(let j=0;j<Math.min(handle.widths.length,12);j++) {
          start+=handle.widths[j]
          const threshold=start-(handle.lineEndTrims?.[j]??0)-.005
          for(const delta of [-1e-10,0,1e-10])widths.add(threshold+delta)
        }
      }
      for(const width of widths) {
        const original=p.layoutWithLines(handle,width,21).lines
        const actual=line(width)
        if(JSON.stringify(original)!==JSON.stringify(actual) || line.count(width)!==original.length)
          throw Error('Mismatch case '+i+' width '+width+' '+JSON.stringify({original,actual}).slice(0,800))
        checks++;lineCount+=original.length
        if(i<common)commonChecks++
      }
      const plain=JSON.parse(JSON.stringify(handle,(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v))
      prepared.push({plain,widths:[...widths].filter(Number.isFinite)})
      line.dispose()
    }
    for(const [input,options] of [['A\nB',{whiteSpace:'pre-wrap'}],['tab\tspace',{whiteSpace:'pre-wrap'}],
      ['space',{letterSpacing:1}],['soft\u00adhyphen',undefined]]) {
      const h=p.prepareWithSegments(input,font,options)
      if(port.compileLines(h,api)!==null) throw Error('Expected JS fallback for '+input)
      rejected.push(input)
    }
    if(port.compileLines(p.prepare('no segments',font), api)!==null) throw Error('Expected segmented data')
    return {prepared, stats:{browser:navigator.userAgent,font,locale:'zh-CN',checks,commonChecks,
      lineCount,corpus:corpus.length,fallbacks:rejected.length+1}}
  },{sweep,binary:binary.toString('base64')})
} finally { await browser.close() }
assert.equal(browserResult.stats.commonChecks,846)

const wasm = new WebAssembly.Instance(new WebAssembly.Module(binary)).exports
const bridges = { wasm }
if (process.platform==='win32' && !process.argv.includes('--web')) {
  const koffi = requireRuntime('koffi')
  const lib = koffi.load(resolve('../build/port/pretext.dll'))
  const input = lib.func('void* pt_input(void)')(), output = lib.func('void* pt_output(void)')()
  const prepare = lib.func('uint32_t pt_prepare(uint32_t)')
  const walk = lib.func('int pt_walk(uint32_t, double)')
  bridges.dll = {
    PretextPrepare(bytes) {
      new Uint8Array(koffi.view(input,bytes.length)).set(bytes)
      return prepare(bytes.length)
    },
    PretextWalk(id,width,out) {
      const count=walk(id,width)
      assert.ok(count*24<=out.length)
      if(count>0)out.set(new Uint8Array(koffi.view(output,count*24)))
      return count
    },
    PretextCount:walk,
    PretextRelease:lib.func('void pt_release(uint32_t)'),
    PretextReset:lib.func('void pt_reset(void)'),
  }
}
const replay={}
for(const [name,bridge] of Object.entries(bridges)) {
  let checks=0
  for(const {plain,widths} of browserResult.prepared) {
    const layout = compileLines(plain,bridge)
    assert.ok(layout)
    for(const width of [...new Set([...widths,Infinity,NaN,-Infinity])]) {
      const ref=layoutWithLines(plain,width,21).lines
      assert.equal(layout.count(width),ref.length)
      assert.deepEqual(layout(width),ref)
      ++checks
    }
    layout.dispose()
  }
  const sample=browserResult.prepared[0].plain
  assert.equal(compileLines({...sample,items:{}},bridge),null)
  const retained=Array.from({length:129},()=>compileLines(sample,bridge))
  const reference=layoutWithLines(sample,89,21).lines
  assert.deepEqual(retained[0](89),reference)
  retained[1].dispose()
  assert.deepEqual(retained[128](89),reference)
  resetBridge(bridge)
  assert.deepEqual(retained[128](89),reference)
  for(const line of retained)line.dispose()
  replay[name]={checks,handleEviction:true,reset:true}
}
// Corrupt lengths, invalid phase data and arena wrap must not alias another
// handle. Large synthetic packets test byte eviction before the 128th entry.
const scratch=new DataView(wasm.memory.buffer,wasm.pt_input(),1835032)
scratch.setUint32(0,0x31425450,true)
scratch.setUint32(4,16384,true)
scratch.setUint32(8,0,true)
scratch.setUint32(12,0,true)
scratch.setFloat64(16,.005,true)
new Uint8Array(wasm.memory.buffer,wasm.pt_input()+24,16384*48).fill(0)
const length=24+16384*48
assert.equal(wasm.pt_prepare(length-1),0)
assert.equal(wasm.pt_prepare(1835033),0)
scratch.setUint32(24,8,true)
assert.equal(wasm.pt_prepare(length),0)
scratch.setUint32(24,0,true)
const first=wasm.pt_prepare(length)
assert.ok(first)
for(let i=0;i<11;i++)assert.ok(wasm.pt_prepare(length))
assert.equal(wasm.pt_walk(first,100),-1)
const report={...browserResult.stats,replay,arenaEviction:true,imports:WebAssembly.Module.imports(new WebAssembly.Module(binary)),wasmBytes:binary.length}
console.log(report)
writeFileSync('../build/port/parity.json',JSON.stringify(report,null,2)+'\n')
