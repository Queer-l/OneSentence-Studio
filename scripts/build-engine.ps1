param([switch]$Offline)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$flags = @('-B')
if ($Offline) { $flags += '-o' }

function Invoke-GameforgeMaven {
    param([Parameter(ValueFromRemainingArguments)] $MavenArgs)
    & mvn @flags @MavenArgs
    if ($LASTEXITCODE -ne 0) { throw "Maven failed with code $LASTEXITCODE." }
}

Push-Location $root
try {
    Invoke-GameforgeMaven '-f' 'engine/pom.xml' 'install'
    Invoke-GameforgeMaven '-f' 'plugins/grid-maze/pom.xml' 'package'
    New-Item -ItemType Directory -Path 'runtime/plugins' -Force | Out-Null
    Copy-Item -LiteralPath 'engine/cli/target/gameforge.jar' -Destination 'runtime/gameforge.jar' -Force
    Copy-Item -LiteralPath 'plugins/grid-maze/target/grid-maze.jar' -Destination 'runtime/plugins/grid-maze.jar' -Force
    if (!(Test-Path -LiteralPath 'runtime/config.json')) {
        Copy-Item -LiteralPath 'runtime-config.example.json' -Destination 'runtime/config.json'
    }
} finally {
    Pop-Location
}
