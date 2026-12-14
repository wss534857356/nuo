# Dot-source in a fresh PowerShell process. This file does not modify user settings.
$BenchRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$Tools = Join-Path $BenchRoot '.tools'
$env:FLUTTER_ROOT = Join-Path $Tools 'flutter'
$Flutter = Join-Path $env:FLUTTER_ROOT 'bin\flutter.bat'
$env:USERPROFILE = Join-Path $Tools 'user'
$env:HOME = $env:USERPROFILE
$env:HOMEDRIVE = [IO.Path]::GetPathRoot($env:HOME).TrimEnd('\')
$env:HOMEPATH = $env:HOME.Substring(2)
$env:LOCALAPPDATA = Join-Path $env:HOME 'AppData\Local'
$env:APPDATA = Join-Path $env:HOME 'AppData\Roaming'
$env:XDG_CONFIG_HOME = Join-Path $env:HOME '.config'
$env:TMP = Join-Path $Tools 'temp'
$env:TEMP = $env:TMP
$env:PUB_CACHE = Join-Path $Tools 'pub-cache'
$env:FLUTTER_SUPPRESS_ANALYTICS = 'true'
$env:DART_SUPPRESS_ANALYTICS = 'true'
$env:CI = 'true'
$env:BOT = 'true'
$env:GIT_TERMINAL_PROMPT = '0'
$env:GIT_CONFIG_GLOBAL = Join-Path $env:HOME '.gitconfig'
$env:GIT_CONFIG_NOSYSTEM = '1'
$env:GIT_CONFIG_COUNT = '1'
$env:GIT_CONFIG_KEY_0 = 'safe.directory'
$env:GIT_CONFIG_VALUE_0 = $env:FLUTTER_ROOT.Replace('\','/')
$env:FLUTTER_STORAGE_BASE_URL = 'https://storage.googleapis.com'
$env:PUB_HOSTED_URL = 'https://pub.dev'
foreach($dir in $env:HOME,$env:LOCALAPPDATA,$env:APPDATA,$env:XDG_CONFIG_HOME,$env:TEMP,$env:PUB_CACHE) {
    [void][IO.Directory]::CreateDirectory($dir)
}
