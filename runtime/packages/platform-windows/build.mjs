// Publish once. The application packager adds the manifest, JS, engine and assets.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

if (process.platform !== 'win32') throw new Error('Build the Windows host on Windows x64.')
const root = dirname(fileURLToPath(import.meta.url))
const out = resolve(root, '../../build/unified/windows')
function run(cmd, args, env=process.env) {
  const result = spawnSync(cmd, args, { cwd:root, windowsHide:true, stdio:'inherit', env })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(cmd+' failed ('+result.status+')')
}

let dotnet = process.env.NATIVEUI_DOTNET || join(tmpdir(),'react-nativeui-sdk','10.0.405','dotnet.exe')
if (!process.env.NATIVEUI_DOTNET && !existsSync(dotnet)) {
  const cached=join(tmpdir(),'paper-runtime-sdk','10.0.405','dotnet.exe')
  const local = spawnSync('dotnet',['--version'],{ cwd:root, encoding:'utf8', windowsHide:true })
  if (/^10\./.test(local.stdout)) dotnet='dotnet'
  else if (existsSync(cached)) dotnet=cached
  else run('powershell.exe',['-NoProfile','-NonInteractive','-File',join(root,'sdk.ps1')])
}
const env = { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT:'1', DOTNET_NOLOGO:'1',
  DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE:'true' }
if (dotnet!=='dotnet') env.DOTNET_ROOT=dirname(dotnet)
run(dotnet,['restore','Host.csproj','-r','win-x64','--locked-mode','--source','https://api.nuget.org/v3/index.json'],env)
run(dotnet,['publish','Host.csproj','--no-restore','-c','Release','-r','win-x64','--self-contained','true',
            '-p:DebugType=None','-p:DebugSymbols=false','-o',out],env)
console.log('Generic Windows host: '+join(out,'PaperHost.exe'))
