$ErrorActionPreference = "Stop"

if ($env:SSL_CERT_FILE) {
    $env:CARGO_HTTP_CAINFO = $env:SSL_CERT_FILE
    $env:CARGO_HTTP_CHECK_REVOKE = "false"
}

Write-Host "Building XExplorer release executable..." -ForegroundColor Cyan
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
Write-Host "Build succeeded: $destExe ($sizeMB MB)" -ForegroundColor Green
