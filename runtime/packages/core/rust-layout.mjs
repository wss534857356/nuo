import {execFileSync} from 'node:child_process'
import {existsSync,mkdirSync} from 'node:fs'
import {join,resolve,delimiter} from 'node:path'
import {fileURLToPath} from 'node:url'

const core=fileURLToPath(new URL('.',import.meta.url))
const src=resolve(core,'../../nuo-renderer/layout/src/lib.rs')
const local=resolve(core,'../../build/cpui-tools')

// Produce one freestanding archive per target. Link it with the C++ scene,
// drag and text objects, keeping the original one-module host contract.
export function rustLayout(out,{wasm=false,large=false}={}){
  const env={...process.env}
  const win=process.platform==='win32'
  const localRust=join(local,'cargo/bin',win?'rustc.exe':'rustc')
  const useLocal=!env.RUSTC && existsSync(localRust)
  if(useLocal){
    env.CARGO_HOME=join(local,'cargo')
    env.RUSTUP_HOME=join(local,'rustup')
    env.PATH=join(local,'cargo/bin')+delimiter+process.env.PATH
  }
  const rustc=env.RUSTC || (useLocal?localRust:'rustc')
  const target=wasm?'wasm32-unknown-unknown':win?'x86_64-pc-windows-msvc':undefined
  const dir=resolve(out,'layout-'+(target||'native')+(large?'-large':''))
  mkdirSync(dir,{recursive:true})
  const args=['--edition=2024','-Cpanic=abort','-Copt-level=3','-Ccodegen-units=1',
    ...(target?['--target',target]:[]),...(wasm?['-Ctarget-feature=+bulk-memory']:[])]
  const build=(...extra)=>execFileSync(rustc,[...args,...extra],{env,stdio:'inherit',windowsHide:true})
  const lib=join(dir,'libnuo_layout.rlib'),archive=join(dir,'libpui.a')
  build('--crate-name','nuo_layout','--crate-type','rlib',...(large?['--cfg','feature="large"']:[]),src,'-o',lib)
  build('--crate-name','nuo_layout_ffi','--crate-type','staticlib','-Clto=fat',
    '--extern','nuo_layout='+lib,join(core,'layout-ffi.rs'),'-o',archive)
  if(wasm)return [archive]
  if(win)return [archive,join(core,'layout.def')]
  // Shared-library builds have no internal users of the public layout ABI.
  // Force extraction of its single object from the Rust archive.
  return [process.platform==='darwin'?'-Wl,-u,_pui_layout':'-Wl,-u,pui_layout',archive]
}
