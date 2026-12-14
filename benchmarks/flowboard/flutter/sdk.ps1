# Install a pinned portable Flutter SDK under this benchmark's ignored .tools directory.
$ErrorActionPreference = 'Stop'
$tools = Join-Path (Split-Path -Parent $PSScriptRoot) '.tools'
[void][IO.Directory]::CreateDirectory($tools)
$asset = 'flutter_windows_3.50.3-stable.zip'
$sha = '83e0f5179acbef95a2f01db609753820296834fb7b4e15907a425726fb9963b3'
$archive = Join-Path $tools $asset
if (!(Test-Path -LiteralPath $archive)) {
    curl.exe -fsSL --retry 3 --connect-timeout 20 ("https://storage.googleapis.com/flutter_infra_release/releases/stable/windows/" + $asset) -o $archive
    if ($LASTEXITCODE) { throw "Flutter SDK download failed" }
}
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $sha) { throw "SDK checksum mismatch" }
if (Test-Path -LiteralPath (Join-Path $tools 'flutter\bin\flutter.bat')) { Write-Output "SDK is already present."; return }
tar.exe -xf $archive -C $tools
if ($LASTEXITCODE) { throw "SDK archive extraction failed" }
