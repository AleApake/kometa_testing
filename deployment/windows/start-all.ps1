param(
    [string]$PublicHealthUrl = "",
    [switch]$WithCelery,
    [switch]$SkipPublicCheck,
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
$BackendUrl = if ($env:BACKEND_URL) { $env:BACKEND_URL.Trim() } elseif ($cfg["BACKEND_URL"]) { $cfg["BACKEND_URL"].Trim() } else { "" }
if (-not $PublicHealthUrl -and $BackendUrl) {
    $PublicHealthUrl = "$($BackendUrl.TrimEnd('/'))/api/health/"
}
if (-not $SkipPublicCheck -and -not $PublicHealthUrl) {
    Write-Error "BACKEND_URL belum diatur di backend/.env. Isi BACKEND_URL atau berikan -PublicHealthUrl; gunakan -SkipPublicCheck hanya untuk pemeriksaan lokal."
    exit 1
}

Write-Host "=== KOMETA Full Startup Orchestrator (Urutan Produksi Windows) ==="
Write-Host "[1/6] Preflight MariaDB 10.11 pada ${DbHost}:${DbPort}..."
Write-Host "[2/6] Django system check (--database default & migrate --check)..."
Write-Host "[3/6] Waitress WSGI server di 127.0.0.1:8000..."
Write-Host "[4/6] Local API health check (http://127.0.0.1:8000/api/health/)..."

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
    Write-Error "Gagal pada tahap 1-4 (MariaDB port ${DbPort} / Django check / Waitress 8000 / local health check)."
    exit $LASTEXITCODE
}

Write-Host "[5/6] Memastikan Tailscale Funnel aktif menuju http://127.0.0.1:8000..."
$TailscaleScript = Join-Path $BackendDir "scripts\start_tailscale_funnel.ps1"
if (-not (Test-Path $TailscaleScript)) {
    Write-Error "Skrip $TailscaleScript tidak ditemukan."
    exit 1
}
$FunnelArgs = @{
    TargetPort      = 8000
    SkipLocalCheck  = $true
    SkipPublicCheck = $true
}
& $TailscaleScript @FunnelArgs
if ($LASTEXITCODE -ne 0) {
    Write-Error "Gagal pada tahap 5 (Tailscale Funnel)."
    exit $LASTEXITCODE
}

Write-Host "[6/6] Verifikasi akhir kesehatan lokal, MariaDB ${DbHost}:${DbPort}, & Public API ($PublicHealthUrl)..."
$HealthParams = @{
    DbHost              = $DbHost
    DbPort              = $DbPort
    PublicHealthUrl     = $PublicHealthUrl
    Retries             = $Retries
    RetryDelaySeconds   = $RetryDelaySeconds
    CheckMariaDbVersion = $true
    CheckTailscale      = $true
}
if ($SkipPublicCheck) {
    $HealthParams["SkipPublicCheck"] = $true
}

& (Join-Path $PSScriptRoot "health-check.ps1") @HealthParams
if ($LASTEXITCODE -ne 0) {
    Write-Error "Gagal pada tahap 6 (Health check lokal/publik)."
    exit $LASTEXITCODE
}

Write-Host "[PASS] Seluruh 6 tahapan startup KOMETA berhasil (MariaDB ${DbHost}:${DbPort} -> Django -> Waitress :8000 -> Tailscale Funnel -> Public Health OK)."
