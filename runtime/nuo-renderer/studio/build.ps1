# Build both hosts without Node. The generated HTML works offline.
param([ValidateSet('all','web','windows','bundle')][string]$Target='all')
$ErrorActionPreference='Stop'
$dir=$PSScriptRoot
$root=Split-Path $dir
$runtime=Split-Path $root
$tools=Join-Path $runtime 'build/cpui-tools'
$out=Join-Path $dir 'build'
$cache=Join-Path $runtime 'build/cpui-target'
$cli=Join-Path $tools 'wasm-bindgen-0.2.130-x86_64-pc-windows-msvc/wasm-bindgen.exe'
if (!(Test-Path -LiteralPath $cli)) { $cli='wasm-bindgen' }
$original=$env:Path,$env:CARGO_HOME,$env:RUSTUP_HOME,$env:CARGO_TARGET_DIR
function Read-StudioText([string]$Path) { [IO.File]::ReadAllText((Join-Path $dir $Path)) }
function Read-StudioBase64([string]$Path) { [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $dir $Path))) }
function Build-StudioPackage([string]$Feature,[string[]]$Extra) {
    if ($Feature -eq 'desktop') {
        & cargo build --manifest-path "$dir/Cargo.toml" --locked --release --no-default-features --features $Feature @Extra
    } else {
        # wasm-bindgen consumes the compiler target_features metadata before stripping.
        & cargo rustc --manifest-path "$dir/Cargo.toml" --locked --release --no-default-features --features $Feature @Extra -- -Cstrip=none
    }
    if ($LASTEXITCODE) {throw "Failed to build $Feature"}
}
try{
    if(Test-Path -LiteralPath (Join-Path $tools 'cargo/bin/cargo.exe')){
        $env:CARGO_HOME=Join-Path $tools 'cargo'
        $env:RUSTUP_HOME=Join-Path $tools 'rustup'
        $env:Path=(Join-Path $env:CARGO_HOME 'bin')+';'+$env:Path
    }
    $env:CARGO_TARGET_DIR=$cache
    New-Item -Path $out -ItemType Directory -Force | Out-Null
    if($Target -in 'windows','all'){
        Build-StudioPackage desktop @('--bin','nuo-studio')
        Copy-Item -LiteralPath "$cache/release/nuo-studio.exe" -Destination "$out/nuo-studio.exe"
        Write-Output "$out/nuo-studio.exe"
    }
    if($Target -in 'web','all'){
        foreach($mode in 'webgl','webgpu'){
            Build-StudioPackage $mode @('--target','wasm32-unknown-unknown','--lib')
            $global=if($mode -eq 'webgl'){'studio_gl'}else{'studio_gpu'}
            & $cli --target no-modules --no-modules-global $global --no-typescript --out-dir $out --out-name $mode "$cache/wasm32-unknown-unknown/release/nuo_studio.wasm"
            if ($LASTEXITCODE) {throw 'Failed to generate browser bindings'}
        }
    }
    if($Target -in 'web','bundle','all'){
        $clips=foreach($name in 'glass','board','studio'){Read-StudioBase64 "../../../example/short-video/$name.mjpeg"}
        $payload=@{clips=$clips;font=Read-StudioBase64 '../fonts/board/Board.ttf';webgl2=Read-StudioBase64 'build/webgl_bg.wasm';webgpu=Read-StudioBase64 'build/webgpu_bg.wasm'} | ConvertTo-Json -Compress
        $page=Read-StudioText 'studio.html'
        $hostCode='window.payload='+$payload+";"+[Environment]::NewLine+(Read-StudioText 'host.js')
        $licenses=(Read-StudioText '../fonts/board/OFL.txt')+[Environment]::NewLine+(Read-StudioText '../../../example/short-video/jpeg-decoder-LICENSE.txt')
        $page=$page.Replace('__LICENSE__',$licenses).Replace('__GL__',(Read-StudioText 'build/webgl.js')).Replace('__GPU__',(Read-StudioText 'build/webgpu.js')).Replace('__HOST__',$hostCode)
        [IO.File]::WriteAllText("$out/index.html",$page,[Text.UTF8Encoding]::new($false))
        Write-Output "$out/index.html"
    }
    Copy-Item -LiteralPath "$dir/../../../example/short-video/jpeg-decoder-LICENSE.txt" -Destination $out
    Copy-Item -LiteralPath "$root/fonts/board/OFL.txt" -Destination "$out/OFL.txt"
} finally {
    $env:Path,$env:CARGO_HOME,$env:RUSTUP_HOME,$env:CARGO_TARGET_DIR=$original
}
