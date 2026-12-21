param(
    [switch]$SkipTests,
    [switch]$Installer
)

$ErrorActionPreference = "Stop"

if ($env:SSL_CERT_FILE) {
    $env:CARGO_HTTP_CAINFO = $env:SSL_CERT_FILE
    $env:CARGO_HTTP_CHECK_REVOKE = "false"
}

if (-not $SkipTests) {
    Write-Host "[1/4] Running Frontend unit tests (Vitest)..." -ForegroundColor Cyan
    & npm.cmd test
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Frontend tests failed with exit code $LASTEXITCODE"
        exit $LASTEXITCODE
    }

    Write-Host "[2/4] Running TypeScript & Vite production build check..." -ForegroundColor Cyan
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Frontend build check failed with exit code $LASTEXITCODE"
        exit $LASTEXITCODE
    }

    Write-Host "[3/4] Running Rust backend unit tests (cargo test)..." -ForegroundColor Cyan
    Push-Location (Join-Path $PSScriptRoot "src-tauri")
    try {
        & cargo test
        $testExitCode = $LASTEXITCODE
    } finally {
        Pop-Location
    }
    if ($testExitCode -ne 0) {
        Write-Error "Rust tests failed with exit code $testExitCode"
        exit $testExitCode
    }
} else {
    Write-Host "Skipping tests (-SkipTests specified)." -ForegroundColor Yellow
}

Write-Host "[4/4] Building XExplorer release executable..." -ForegroundColor Cyan
& npm.cmd run build:exe
if ($LASTEXITCODE -ne 0) {
    Write-Error "Build failed with exit code $LASTEXITCODE"
    exit $LASTEXITCODE
}

$sourceExe = Join-Path $PSScriptRoot "src-tauri\target\release\xexplorer.exe"
if (-not (Test-Path $sourceExe)) {
    Write-Error "Cannot find built executable at $sourceExe"
    exit 1
}

$releaseDir = Join-Path $PSScriptRoot "release"
New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
$destExe = Join-Path $releaseDir "XExplorer.exe"
Copy-Item -Path $sourceExe -Destination $destExe -Force

$sizeMB = [Math]::Round((Get-Item $destExe).Length / 1MB, 2)
Write-Host "Executable ready: $destExe ($sizeMB MB)" -ForegroundColor Green

if ($Installer) {
    Write-Host "Building NSIS installer..." -ForegroundColor Cyan
    & npm.cmd run build:installer
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Installer build failed with exit code $LASTEXITCODE"
        exit $LASTEXITCODE
    }
    $nsisDir = Join-Path $PSScriptRoot "src-tauri\target\release\bundle\nsis"
    if (Test-Path $nsisDir) {
        Get-ChildItem -Path $nsisDir -Filter "*.exe" | ForEach-Object {
            $destSetup = Join-Path $releaseDir $_.Name
            Copy-Item -Path $_.FullName -Destination $destSetup -Force
            $setupMB = [Math]::Round((Get-Item $destSetup).Length / 1MB, 2)
            Write-Host "Installer ready: $destSetup ($setupMB MB)" -ForegroundColor Green
        }
    }
}
