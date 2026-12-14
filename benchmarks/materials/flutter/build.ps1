param([ValidateSet('ck','sw','both')][string]$Variant='both')
$ErrorActionPreference='Stop'
# Reuse the pinned, isolated Flutter toolchain from the whiteboard benchmark.
$fixture=Join-Path $PSScriptRoot '..\..\flowboard\flutter'
. (Join-Path $fixture 'env.ps1')
$dart=Join-Path $env:FLUTTER_ROOT 'bin\cache\dart-sdk\bin\dart.exe'
$cli=Join-Path $env:FLUTTER_ROOT 'bin\cache\flutter_tools.snapshot'
$version=Get-Content -LiteralPath (Join-Path $env:FLUTTER_ROOT 'bin\cache\flutter.version.json') -Raw | ConvertFrom-Json
if ($version.frameworkVersion -ne '3.50.3') { throw 'Use the Flutter 3.50.3 reference SDK.' }
$stage=Join-Path $Tools 'staging\materials'
$lib=Join-Path $stage 'lib'
[void][IO.Directory]::CreateDirectory($lib)
[void][IO.Directory]::CreateDirectory((Join-Path $stage 'fonts'))
$font=Join-Path $env:FLUTTER_ROOT 'bin\cache\dart-sdk\bin\resources\devtools\assets\fonts\Roboto\Roboto-Regular.ttf'
Copy-Item -LiteralPath $font -Destination (Join-Path $stage 'fonts\Roboto-Regular.ttf') -Force
foreach ($item in @('pubspec.lock','pubspec.yaml','web')) {
  Copy-Item -LiteralPath (Join-Path $fixture $item) -Destination $stage -Force -Recurse
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'main.dart') -Destination $lib -Force
node --experimental-strip-types (Join-Path $PSScriptRoot 'generate.mjs') $lib
if ($LASTEXITCODE -ne 0) {throw 'Cannot export the shared scene.'}
$targets=if ($Variant -eq 'both') { 'ck','sw' } else { $Variant }
Push-Location -LiteralPath $stage
try {
  & $dart --disable-dart-dev $cli --no-version-check --suppress-analytics pub get --offline
  if ($LASTEXITCODE -ne 0){ throw 'Offline package restore failed. Prepare the whiteboard SDK cache first.' }
  foreach ($target in $targets) {
    $dest=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\build\flutter-$target"))
    $opts=@('build','web','--release','--no-pub','--no-web-resources-cdn','--output',$dest)
    if ($target -eq 'sw') {$opts+='--wasm'} else {$opts+='--no-wasm-dry-run'}
    & $dart --disable-dart-dev $cli --no-version-check --suppress-analytics @opts
    if ($LASTEXITCODE -ne 0) { throw "Build failed for $target." }
  }
} finally { Pop-Location }
