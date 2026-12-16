param(
    [string]$LocalHealthUrl = "http://127.0.0.1:8000/api/health/",
    [string]$PublicHealthUrl = "https://api.kometa.DOMAIN-UTAMA/api/health/",
    [string]$DbHost = "127.0.0.1",
    [int]$DbPort = 3306,
    [int]$Retries = 5,
    [int]$RetryDelaySeconds = 3,
    [switch]$CheckMariaDbVersion,
    [switch]$CheckRedis,
    [switch]$CheckCloudflareService,
    [switch]$SkipPublicCheck
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$BackendDir = Join-Path $RepoRoot "backend"
$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"
$PythonExe = if (Test-Path $VenvPython) { $VenvPython } else { "python" }

function Test-TcpPort {
    param([string]$HostName, [int]$Port, [int]$TimeoutMs = 2000)
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect($HostName, $Port, $null, $null)
        $ok = $iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)
        return ($ok -and $client.Connected)
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Invoke-HealthWithRetry {
    param([string]$Url, [string]$Label, [int]$TimeoutSec)
    for ($i = 1; $i -le $Retries; $i++) {
        try {
            $resp = Invoke-RestMethod -Uri $Url -Method Get -TimeoutSec $TimeoutSec
            if ($resp.status -eq "ok" -and $resp.database -eq $true) {
                Write-Host "[OK] ${Label} (${Url}): status=$($resp.status), engine=$($resp.engine)"
                return $true
            }
        } catch {
            if ($i -lt $Retries) {
                Write-Warning "[KOMETA] Percobaan $i/$Retries ke $Url gagal: $($_.Exception.Message)"
                Start-Sleep -Seconds $RetryDelaySeconds
            } else {
                Write-Warning "[FAIL] $Label ($Url) gagal setelah $Retries percobaan: $($_.Exception.Message)"
            }
        }
    }
    return $false
}

$failures = 0

Write-Host "=== KOMETA Production Health Check ==="
if (Test-TcpPort -HostName $DbHost -Port $DbPort) {
    Write-Host "[OK] MariaDB (${DbHost}:${DbPort}) terbuka."
} else {
    Write-Warning "[FAIL] MariaDB (${DbHost}:${DbPort}) tidak aktif."
    $failures++
}

if ($CheckMariaDbVersion) {
    & $PythonExe (Join-Path $BackendDir "scripts\check_mariadb.py")
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "[FAIL] Validasi versi MariaDB 10.11 & koneksi kometa_db gagal."
        $failures++
    }
}

if ($CheckRedis) {
    if (Test-TcpPort -HostName "127.0.0.1" -Port 6379) {
        Write-Host "[OK] Redis (127.0.0.1:6379) terbuka."
    } else {
        Write-Warning "[FAIL] Redis (127.0.0.1:6379) tidak aktif."
        $failures++
    }
}

if (-not (Invoke-HealthWithRetry -Url $LocalHealthUrl -Label "Waitress Django Lokal" -TimeoutSec 5)) {
    $failures++
}

if ($CheckCloudflareService) {
    $svc = Get-Service -Name "cloudflared" -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -eq "Running") {
        Write-Host "[OK] Windows Service 'cloudflared' aktif (StartType: $($svc.StartType))."
    } else {
        Write-Warning "[FAIL] Windows Service 'cloudflared' tidak aktif atau belum terpasang."
        $failures++
    }
}

if (-not $SkipPublicCheck) {
    if (-not (Invoke-HealthWithRetry -Url $PublicHealthUrl -Label "Cloudflare Named Tunnel HTTPS" -TimeoutSec 8)) {
        $failures++
    }
}

if ($failures -gt 0) {
    Write-Error "Health check selesai dengan $failures kegagalan."
    exit 1
}

Write-Host "[PASS] Seluruh pemeriksaan kesehatan KOMETA lolos."
