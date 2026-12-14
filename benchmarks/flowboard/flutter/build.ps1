param([ValidateSet('ck','sw','both')][string]$Variant='both')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'env.ps1')
if (!(Test-Path -LiteralPath $Flutter)) { throw 'Run the SDK setup first.' }
# Flutter normally preloads the bundled packages only when PUB_CACHE is not
# set. Keep our explicit isolated cache and populate it from the verified SDK.
$dart = Join-Path $env:FLUTTER_ROOT 'bin\cache\dart-sdk\bin\dart.exe'
$packages = Get-ChildItem -LiteralPath (Join-Path $env:FLUTTER_ROOT '.pub-preload-cache') -Filter '*.tar.gz' |
    Where-Object { $_.Name -match '^(characters|collection|listen|material_color_utilities|meta|vector_math)-[0-9]' } |
    ForEach-Object { $_.FullName }
& $dart pub --suppress-analytics cache preload @packages
if ($LASTEXITCODE) { throw 'Cannot prepare isolated package cache.' }
# Invoke the bundled CLI snapshot directly so cmd.exe AutoRun scripts cannot
# interfere with the isolated USERPROFILE or trigger a global SDK refresh.
$cli = Join-Path $env:FLUTTER_ROOT 'bin\cache\flutter_tools.snapshot'
$versions = & $dart --disable-dart-dev $cli --no-version-check --suppress-analytics --version --machine
if ($LASTEXITCODE) { throw 'Cannot start Flutter' }
$version = $versions | ConvertFrom-Json
if ($version.frameworkVersion -ne '3.50.3') { throw 'This reference pins Flutter 3.50.3' }
$versions | Set-Content -LiteralPath (Join-Path $Tools 'sdk-version.json') -Encoding UTF8

# Distinct staging folders keep generated files and SDK caches out of the source tree.
$targets = if ($Variant -eq 'both') { 'ck','sw' } else { $Variant }
foreach ($target in $targets) {
    $stage = Join-Path $Tools "staging\$target"
    $dest = Join-Path $BenchRoot "build\flutter-$target"
    [void][IO.Directory]::CreateDirectory((Join-Path $stage 'fonts'))
    $font = Join-Path $env:FLUTTER_ROOT 'bin\cache\dart-sdk\bin\resources\devtools\assets\fonts\Roboto\Roboto-Regular.ttf'
    Copy-Item -LiteralPath $font -Destination (Join-Path $stage 'fonts\Roboto-Regular.ttf') -Force
    foreach ($name in 'pubspec.yaml','pubspec.lock','web','lib') {
        $path = Join-Path $PSScriptRoot $name
        if (Test-Path -LiteralPath $path) { Copy-Item -LiteralPath $path -Destination $stage -Recurse -Force }
    }
    Push-Location -LiteralPath $stage
    try {
        & $dart --disable-dart-dev $cli --no-version-check --suppress-analytics pub get --offline
        if ($LASTEXITCODE) { throw 'Flutter pub get failed.' }
        $argsList = @('build','web','--release','--no-pub','--no-web-resources-cdn','--output',$dest)
        if ($target -eq 'sw') { $argsList += '--wasm' }
        else { $argsList += '--no-wasm-dry-run' }
        & $dart --disable-dart-dev $cli --no-version-check --suppress-analytics @argsList
        if ($LASTEXITCODE) { throw "Flutter build failed for $target" }
    } finally { Pop-Location }
}
