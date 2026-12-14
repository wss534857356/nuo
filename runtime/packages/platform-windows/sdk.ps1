# Portable fallback. No MSI, elevation, or changes to the machine's SDK settings.
$ErrorActionPreference = 'Stop'
$folder = Join-Path $env:TEMP 'react-nativeui-sdk'
$dest = Join-Path $folder '10.0.405'
$zip = Join-Path $folder 'sdk-10.0.405-win-x64.zip'
# https://dotnetcli.blob.core.windows.net/dotnet/release-metadata/10.0/releases.json
$hash = '0f6f74b00a3a610520f722ae54ef00fdd5039df797eae23f42ed705a0d7d156759ca4aedbf888f5039d60d75e9a547e330e03e3f73a567a06c519fb09237c282'
New-Item -ItemType Directory -Force -Path $dest | Out-Null
if (!(Test-Path -LiteralPath $zip) -or (Get-FileHash -LiteralPath $zip -Algorithm SHA512).Hash -ne $hash) {
    curl.exe -fsSL --retry 2 --connect-timeout 20 'https://builds.dotnet.microsoft.com/dotnet/Sdk/10.0.405/dotnet-sdk-10.0.405-win-x64.zip' -o $zip
    if ($LASTEXITCODE -ne 0) { throw 'SDK download failed' }
}
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA512).Hash -ne $hash) { throw 'Invalid SDK checksum' }
tar.exe -xf $zip -C $dest
if ($LASTEXITCODE -ne 0) { throw 'SDK extraction failed' }
