// Stage a private copy of the production WPF host. Source files and the
// product DLLs under runtime/ are only read, never compiled or edited in place.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile,writeFile,mkdir,readdir,copyFile } from 'node:fs/promises'
import { join,resolve,dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir, homedir } from 'node:os'
import { createHash } from 'node:crypto'

if (process.platform!=='win32' || process.arch!=='x64') throw Error('Requires Windows x64')
const here=dirname(fileURLToPath(import.meta.url))
const runtime=resolve(here,'../../../runtime')
const windows=join(runtime,'packages/platform-windows')
const dir=resolve(here,'../build/windows')
const source=join(dir,'src')
const out=join(dir,'bin')
const scene=join(runtime,'dist/typography/windows/scene.dll')
if (!existsSync(scene)) throw Error('Missing release scene.dll from runtime/dist/typography/windows')
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
await mkdir(source,{recursive:true})
const sources={}
for(const entry of await readdir(windows,{withFileTypes:true})){
  const name=entry.name
  if (!entry.isFile() || name==='Program.cs' || !/\.(cs|xaml|csproj|manifest|lock\.json)$/.test(name)) continue
  const bytes=await readFile(join(windows,name))
  sources[name]=sha(bytes)
  if(name==='RuntimeHost.cs'){
    const marker='public sealed class RuntimeHost : IDisposable'
    const original=bytes.toString('utf8')
    if(!original.includes(marker)) throw Error('Unexpected RuntimeHost declaration')
    // Only the declaration changes. All measurement and PTX1 code stays original.
    await writeFile(join(source,name), original.replace(marker,'public sealed partial class RuntimeHost : IDisposable'))
  } else await writeFile(join(source,name),bytes)
}
await copyFile(join(here,'Benchmark.cs'),join(source,'Program.cs'))

const env={...process.env, DOTNET_NOLOGO:'1',DOTNET_CLI_TELEMETRY_OPTOUT:'1',
  DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE:'true',DOTNET_CLI_HOME:join(dir,'sdk-home')}
// Use the already restored, lock-verified packages as a local feed whenever possible.
const originalCache=process.env.NUGET_PACKAGES || join(homedir(),'.nuget/packages')
const feeds=existsSync(originalCache)?['--source',originalCache]:[]
function exec(file,args) {
  const result=spawnSync(file,args,{cwd:source,windowsHide:true,stdio:'inherit',env})
  if(result.error) throw result.error
  if(result.status!==0) throw Error(file+' exited '+result.status)
}
const locations=[join(tmpdir(),'react-nativeui-sdk'),join(tmpdir(),'nuo-runtime-sdk'),join(tmpdir(),'paper-runtime-sdk'),join(dir,'tools/react-nativeui-sdk')]
const cached=locations.map(s=>join(s,'10.0.405','dotnet.exe'))
let sdk=process.env.NATIVEUI_DOTNET || cached.find(f=>existsSync(f))
if(!sdk){
  const installed=spawnSync('dotnet',['--version'],{encoding:'utf8',windowsHide:true,cwd:source,env})
  if(/^10\./.test(installed.stdout)) sdk='dotnet'
  else {
    env.TEMP=env.TMP=join(dir,'tools')
    await mkdir(env.TEMP,{recursive:true})
    exec('powershell.exe',['-NoProfile','-NonInteractive','-File',join(windows,'sdk.ps1')])
    sdk=cached.at(-1)
  }
}
if (sdk!=='dotnet') env.DOTNET_ROOT=dirname(sdk)
exec(sdk,['restore','Host.csproj','-r','win-x64','--locked-mode','--disable-build-servers',
  ...feeds,'--source','https://api.nuget.org/v3/index.json'])
exec(sdk,['publish','Host.csproj','-c','Release','-r','win-x64','--self-contained','true','--no-restore',
  '--disable-build-servers','-p:UseSharedCompilation=false','-p:DebugType=None','-p:DebugSymbols=false','-o',out])
await copyFile(scene,join(out,'scene.dll'))
const sdkVersion=spawnSync(sdk,['--version'],{env,encoding:'utf8',windowsHide:true,cwd:source}).stdout.trim()
const hashes={}
for (const file of ['NuoHost.exe','NuoHost.dll','ClearScript.Core.dll','ClearScript.V8.dll','ClearScriptV8.win-x64.dll','scene.dll'])
  hashes[file]=sha(await readFile(join(out,file)))
if (hashes['scene.dll']!==sha(await readFile(scene))) throw Error('PTX1 DLL copy failed')
await writeFile(join(dir,'build.json'),JSON.stringify({
  sdkVersion,source:'runtime/packages/platform-windows',scene:'runtime/dist/typography/windows/scene.dll',
  sources,harness:sha(await readFile(join(here,'Benchmark.cs'))),hashes
},null,2)+'\n')
console.log('Built isolated native text benchmark: '+join(out,'NuoHost.exe'))
