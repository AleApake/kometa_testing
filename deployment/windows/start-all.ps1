param(
    [string]$PublicHealthUrl = "https://api.kometa.DOMAIN-UTAMA/api/health/",
    [switch]$WithCelery,
    [switch]$SkipPublicCheck,
    [int]$Retries = 5,
    [int]$RetryDelaySeconds = 3
)

$ErrorActionPreference = "Stop"

Write-Host "=== KOMETA Full Startup Orchestrator (Urutan Produksi Windows) ==="

# Langkah 1 - 5: XAMPP MariaDB aktif -> Validasi DB -> Django Check -> Waitress 127.0.0.1:8000 -> Health check lokal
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
    Write-Error "Gagal pada tahap startup MariaDB / Django / Waitress lokal."
    exit $LASTEXITCODE
}

# Langkah 6: Pastikan Cloudflare Named Tunnel aktif (Windows Service atau background process)
$svc = Get-Service -Name "cloudflared" -ErrorAction SilentlyContinue
if ($svc) {
    if ($svc.Status -ne "Running") {
        Write-Host "[KOMETA] Memulai Windows Service 'cloudflared'..."
        Start-Service -Name "cloudflared"
        Start-Sleep -Seconds 2
    } else {
        Write-Host "[OK] Windows Service 'cloudflared' sudah aktif."
    }
} else {
    Write-Host "[KOMETA] Service 'cloudflared' belum terpasang. Menjalankan tunnel background dari ~/.cloudflared/config.yml..."
    & (Join-Path $PSScriptRoot "start-cloudflare.ps1") -Background
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Gagal memulai Cloudflare Named Tunnel."
        exit $LASTEXITCODE
    }
}

# Langkah 7: Health check lokal & HTTPS publik dengan retry
$HealthParams = @{
    PublicHealthUrl     = $PublicHealthUrl
    Retries             = $Retries
    RetryDelaySeconds   = $RetryDelaySeconds
    CheckMariaDbVersion = $true
}
if ($SkipPublicCheck) {
    $HealthParams["SkipPublicCheck"] = $true
}

& (Join-Path $PSScriptRoot "health-check.ps1") @HealthParams
if ($LASTEXITCODE -ne 0) {
    Write-Error "Health check akhir gagal."
    exit $LASTEXITCODE
}

Write-Host "[PASS] Seluruh 7 tahapan startup KOMETA berhasil dan siap melayani trafik."
