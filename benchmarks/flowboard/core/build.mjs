import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { rustLayout } from '../../../runtime/packages/core/rust-layout.mjs'
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const runtime = resolve('../../../runtime')
const zig = process.env.ZIG || resolve(runtime, 'build/compiler/ziglang/zig.exe')
const api = ['rsc_version','rsc_capabilities','rsc_abort','pui_input','pui_output','pui_layout','rsc_input','rsc_create','rsc_destroy',
  'pdg_input','pdg_output','pdg_begin','pdg_move','pdg_end',
  'ptx_input','ptx_output','ptx_layout',
  'rsc_stage','rsc_activate','rsc_hit','probe_commit','probe_layout','probe_points','probe_ids','probe_hits']
const replace = (text, from, to) => {
  if (!text.includes(from)) throw Error('Input source changed: '+from)
  return text.replace(from,to)
}
const playground = process.argv.includes('--playground')
for (const config of playground ? ['extended'] : ['control', 'extended']) {
  const dir = resolve('build', playground?'playground':config)
  mkdirSync(dir,{recursive:true})
  copyFileSync('loop.cpp',resolve(dir,'loop.cpp'))
  for (const file of ['scene.h','scene.cpp','layout.h','drag.h','drag.cpp','text.h','text.cpp','layout.ts','codec.ts']) {
    let src = readFileSync(resolve(runtime,'packages',file.endsWith('.ts')?'protocol':'core',file),'utf8')
    if (config==='extended') {
      if (file==='scene.cpp') src=replace(replace(src,'MaxRects = 4096','MaxRects = 16384'),'MaxBytes = 131072','MaxBytes = 524288')
      if (file==='layout.ts') src=replace(src,'nodes.length > 4096','nodes.length > 16384')
      if (file==='codec.ts') src=replace(replace(src,'MAX_RECTS = 4096','MAX_RECTS = 16384'),'MAX_BYTES = 128','MAX_BYTES = 512')
    }
    writeFileSync(resolve(dir,file),src)
  }
  const cc = (...args) => execFileSync(zig,['cc','-std=c++17','-O2','-fno-exceptions','-fno-rtti',
    '-ffp-contract=off','-s','scene.cpp','drag.cpp','text.cpp','loop.cpp',
    ...rustLayout(dir,{wasm:args.includes('wasm32-freestanding'),large:config==='extended'}),...args],{cwd:dir,stdio:'inherit'})
  cc('-target','wasm32-freestanding','-ffreestanding','-nostdlib','-mbulk-memory','-Wl,--no-entry',
    '-Wl,--export-memory',...api.map(fn=>'-Wl,--export='+fn),'-o','scene.wasm')
  if(!playground) cc('-target','x86_64-windows-gnu','-shared','-o','scene.dll')
  console.log('Isolated build',config)
}
