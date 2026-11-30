$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$archiveName = 'zulu21.54.201-ca-jre21.0.13.1-win_x64.zip'
$expectedHash = '888995f738298e22c34c3e4bf72230573360e4b63a19455ec76c0bf59235a972'
$downloadUrl = "https://cdn.azul.com/zulu/bin/$archiveName"

function Get-Sha256($path) {
    $stream = [IO.File]::OpenRead($path)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try {
        return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
    } finally {
        $algorithm.Dispose()
        $stream.Dispose()
    }
}

Push-Location $root
try {
    & npm.cmd run build:engine
    if ($LASTEXITCODE) { throw 'Engine build failed.' }

    & npm.cmd run build:editor
    if ($LASTEXITCODE) { throw 'Editor build failed.' }

    $archive = Join-Path $root "runtime/$archiveName"
    if (!(Test-Path -LiteralPath $archive) -or (Get-Sha256 $archive) -ne $expectedHash) {
        & curl.exe --ssl-revoke-best-effort --fail --location --retry 2 --connect-timeout 15 --max-time 240 --output $archive $downloadUrl
        if ($LASTEXITCODE) { throw 'Java runtime download failed.' }
    }
    if ((Get-Sha256 $archive) -ne $expectedHash) { throw 'Java runtime checksum mismatch.' }

    $javaDirectory = Join-Path $root 'runtime/installer-java'
    $extractDirectory = Join-Path $root "runtime/java-extract-$([guid]::NewGuid())"
    try {
        New-Item -ItemType Directory -Path $extractDirectory | Out-Null
        & tar.exe -xf $archive -C $extractDirectory
        if ($LASTEXITCODE) { throw 'Java runtime extraction failed.' }
        $javaRoot = @(Get-ChildItem -LiteralPath $extractDirectory -Directory)
        if ($javaRoot.Count -ne 1 -or !(Test-Path -LiteralPath (Join-Path $javaRoot[0].FullName 'bin/java.exe'))) {
            throw 'Java runtime archive has an unexpected layout.'
        }
        if (Test-Path -LiteralPath $javaDirectory) {
            $resolved = (Resolve-Path -LiteralPath $javaDirectory).Path
            if ($resolved -ne [IO.Path]::GetFullPath($javaDirectory)) { throw 'Unexpected Java staging path.' }
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
        Move-Item -LiteralPath $javaRoot[0].FullName -Destination $javaDirectory
    } finally {
        if (Test-Path -LiteralPath $extractDirectory) {
            $resolved = (Resolve-Path -LiteralPath $extractDirectory).Path
            if ($resolved -eq [IO.Path]::GetFullPath($extractDirectory)) {
                Remove-Item -LiteralPath $resolved -Recurse -Force
            }
        }
    }

    & .\node_modules\.bin\electron-builder.cmd --win nsis --x64 --config scripts/windows-installer.json --publish never
    if ($LASTEXITCODE) { throw 'Windows installer build failed.' }

    $version = (Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json).version
    $installer = "OneSentence-Studio-Setup-$version-x64.exe"
    $destination = New-Item -ItemType Directory -Path '../release' -Force
    $output = Join-Path $destination.FullName $installer
    Copy-Item -LiteralPath "runtime/installer-build/$installer" -Destination $output -Force
    Write-Output "$output"
    Write-Output "SHA-256: $(Get-Sha256 $output)"
} finally {
    Pop-Location
}
