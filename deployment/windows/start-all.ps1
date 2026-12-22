<#
.SYNOPSIS
  Orkestrator startup LOKAL KOMETA (tanpa mengaktifkan Tailscale Funnel secara otomatis).

.DESCRIPTION
  Urutan aman:
    1. Menjalankan pemeriksaan prasyarat (Python, dependensi, .env, MariaDB 3307, status Tailscale).
    2. Menjalankan backend Django + Waitress di 127.0.0.1:8000 (background).
    3. Memverifikasi kesehatan lokal http://127.0.0.1:8000/api/health/ (dan publik hanya jika diminta).
    4. Menampilkan panduan manual untuk mengaktifkan Tailscale Funnel saat pemilik project siap.
#>
param(
    [string]$PublicHealthUrl = "",
    [switch]$WithCelery,
    [switch]$CheckPublic,
    [int]$Retries = 5,
    [int]$RetryDelaySeconds = 3
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$BackendDir = Join-Path $RepoRoot "backend"
$EnvFile = Join-Path $BackendDir ".env"

$cfg = @{}
if (Test-Path $EnvFile) {
    Get-Content $EnvFile | ForEach-Object {
        if ($_ -match '^\s*([^#=]+?)\s*=\s*(.*)\s*$') {
            $cfg[$matches[1].Trim()] = $matches[2].Trim().Trim('"').Trim("'")
        }
    }
}

$DbHost = if ($env:DB_HOST) { $env:DB_HOST } elseif ($cfg["DB_HOST"]) { $cfg["DB_HOST"] } else { "127.0.0.1" }
$DbPort = if ($env:DB_PORT) { [int]$env:DB_PORT } elseif ($cfg["DB_PORT"]) { [int]$cfg["DB_PORT"] } else { 3307 }

Write-Host "=== KOMETA Local Startup Orchestrator (Funnel TIDAK Diaktifkan Otomatis) ==="
Write-Host "[1/3] Memeriksa prasyarat lokal & MariaDB ${DbHost}:${DbPort}..."
& (Join-Path $PSScriptRoot "check-prerequisites.ps1") -DbHost $DbHost -DbPort $DbPort
if ($LASTEXITCODE -ne 0) {
    Write-Error "Gagal pada tahap 1 (prasyarat / MariaDB ${DbHost}:${DbPort})."
    exit $LASTEXITCODE
}

Write-Host "[2/3] Menjalankan backend Django + Waitress di 127.0.0.1:8000..."
$BackendArgs = @{
    Background        = $true
    MaxRetries        = $Retries
    RetryDelaySeconds = $RetryDelaySeconds
}
if ($WithCelery) {
    $BackendArgs["WithCelery"] = $true
}
& (Join-Path $PSScriptRoot "start-backend.ps1") @BackendArgs
if ($LASTEXITCODE -ne 0) {
    Write-Error "Gagal pada tahap 2 (Django check / Waitress 127.0.0.1:8000)."
    exit $LASTEXITCODE
}

Write-Host "[3/3] Memeriksa kesehatan backend lokal dan MariaDB..."
$HealthParams = @{
    DbHost              = $DbHost
    DbPort              = $DbPort
    Retries             = $Retries
    RetryDelaySeconds   = $RetryDelaySeconds
    CheckMariaDbVersion = $true
}
if ($CheckPublic -or $PublicHealthUrl) {
    if ($PublicHealthUrl) {
        $HealthParams["PublicHealthUrl"] = $PublicHealthUrl
    }
    $HealthParams["CheckPublic"] = $true
}
& (Join-Path $PSScriptRoot "health-check.ps1") @HealthParams
if ($LASTEXITCODE -ne 0) {
    Write-Error "Gagal pada tahap 3 (health check)."
    exit $LASTEXITCODE
}

Write-Host ""
Write-Host "[PASS] Backend KOMETA aktif lokal di http://127.0.0.1:8000 (MariaDB ${DbHost}:${DbPort})." -ForegroundColor Green
Write-Host "[INFO] Tailscale Funnel TIDAK diaktifkan otomatis."
Write-Host "       Untuk mengaktifkan secara manual setelah siap, baca docs\tailscale-setup-guide.md atau jalankan:"
Write-Host "         tailscale funnel --bg 8000"
Write-Host "       Untuk menghentikan backend yang dikelola skrip ini:"
Write-Host "         .\deployment\windows\stop-all.ps1"
