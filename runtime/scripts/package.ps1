param([string]$App = '', [switch]$WebOnly)
# Create a pair of self-contained releases and a host-independent application bundle.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dist = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\dist')).Path

function Write-NuoArchive([string]$Folder, [string]$ArchiveName, [string[]]$Required) {
    $source = (Resolve-Path -LiteralPath (Join-Path $release $Folder)).Path
    foreach ($name in $Required) {
        $item = Get-Item -LiteralPath (Join-Path $source $name)
        if ($item.Length -eq 0) { throw "Empty release artifact: $name" }
    }
    $archive = Join-Path $release $ArchiveName
    $stream = [IO.File]::Open($archive, [IO.FileMode]::Create)
    try {
        $zip = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($file in (Get-ChildItem -File -Recurse -LiteralPath $source | Sort-Object FullName)) {
                if ($file.Extension -eq '.pdb') { continue }
                # A previous installation may have published into this directory.
                if ($Folder -eq 'windows' -and $file.Name -match '^PaperHost\.(exe|dll|deps\.json|runtimeconfig\.json)$') { continue }
                if ($ArchiveName -eq 'application.zip' -and !($file.Name -in @('app.js','app.json') -or
                      $file.FullName.StartsWith((Join-Path $source 'assets\')))) { continue }
                $entry = $file.FullName.Substring($source.Length + 1).Replace('\','/')
                [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $zip, $file.FullName, $entry, [IO.Compression.CompressionLevel]::Optimal)
            }
        } finally { $zip.Dispose() }
    } finally { $stream.Dispose() }
    # Each compressed entry must decode to exactly the same bytes as the release.
    $zip = [IO.Compression.ZipFile]::OpenRead($archive)
    try {
        foreach ($entry in $zip.Entries) {
            $inputStream = $entry.Open()
            try { $decoded = (Get-FileHash -Algorithm SHA256 -InputStream $inputStream).Hash }
            finally { $inputStream.Dispose() }
            $original = (Get-FileHash -LiteralPath (Join-Path $source $entry.FullName) -Algorithm SHA256).Hash
            if ($decoded -ne $original) { throw "Zip verification failed: $($entry.FullName)" }
        }
        Write-Output "$ArchiveName verified $($zip.Entries.Count) files"
    } finally { $zip.Dispose() }
}


$names = if ($App) { @($App) } else {
    @('..\apps','..\..\example\react') | ForEach-Object { Join-Path $PSScriptRoot $_ } |
        Where-Object {Test-Path -LiteralPath $_} | ForEach-Object { Get-ChildItem -Directory -LiteralPath $_ } |
        Where-Object {Test-Path -LiteralPath (Join-Path $_.FullName 'App.tsx')} |
        Select-Object -ExpandProperty Name | Sort-Object -Unique
}
foreach ($name in $names) {
    if ($name -notmatch '^[a-zA-Z0-9_-]+$') { throw 'Invalid app name' }
    $release = Join-Path $dist $name
    if (!$WebOnly) {
        Write-NuoArchive 'windows' 'windows-x64.zip' @(
            'NuoHost.exe','NuoHost.dll','host.js','app.js','app.json','scene.dll','libSkiaSharp.dll','THIRD-PARTY-NOTICES.txt')
    }
    Write-NuoArchive 'web' 'web.zip' @(
        'index.html','worker.html','app.js','app.json','host.js','style.css','scene.wasm','canvaskit.js','canvaskit.wasm','THIRD-PARTY-NOTICES.txt')
    Write-NuoArchive 'web' 'application.zip' @('app.js','app.json')
    $hashes = foreach ($file in @('windows-x64.zip','web.zip','application.zip','index.html','worker.html')) {
        if ($WebOnly -and $file -eq 'windows-x64.zip' -and !(Test-Path -LiteralPath (Join-Path $release $file))) { continue }
        $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $release $file)).Hash.ToLowerInvariant()
        "$hash  $file"
    }
    $hashes | Set-Content -LiteralPath (Join-Path $release 'SHA256SUMS.txt') -Encoding Ascii
    Write-Output "$name verified"
}
