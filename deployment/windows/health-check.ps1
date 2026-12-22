param(
    [string]$LocalHealthUrl = "http://127.0.0.1:8000/api/health/",
    [string]$PublicHealthUrl = "",
    [string]$DbHost = "",
    [int]$DbPort = 0,
    [int]$Retries = 5,
    [int]$RetryDelaySeconds = 3,
    [switch]$CheckMariaDbVersion,
    [switch]$CheckRedis,
    [switch]$CheckTailscale,
    [switch]$CheckCloudflareService,
    [switch]$SkipPublicCheck
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$BackendDir = Join-Path $RepoRoot "backend"
$EnvFile = Join-Path $BackendDir ".env"
$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"
$PythonExe = if (Test-Path $VenvPython) { $VenvPython } else { "python" }

$cfg = @{}
if (Test-Path $EnvFile) {
    Get-Content $EnvFile | ForEach-Object {
        if ($_ -match '^\s*([^#=]+?)\s*=\s*(.*)\s*$') {
            $cfg[$matches[1].Trim()] = $matches[2].Trim().Trim('"').Trim("'")
        }
    }
}
if (-not $DbHost) {
    $DbHost = if ($env:DB_HOST) { $env:DB_HOST } elseif ($cfg["DB_HOST"]) { $cfg["DB_HOST"] } else { "127.0.0.1" }
}
if ($DbPort -le 0) {
    $DbPort = if ($env:DB_PORT) { [int]$env:DB_PORT } elseif ($cfg["DB_PORT"]) { [int]$cfg["DB_PORT"] } else { 3307 }
}
if (-not $PublicHealthUrl) {
    $BackendUrl = if ($env:BACKEND_URL) { $env:BACKEND_URL.Trim() } else { $cfg["BACKEND_URL"] }
    if ($BackendUrl) {
        $PublicHealthUrl = "$($BackendUrl.TrimEnd('/'))/api/health/"
    } elseif (-not $SkipPublicCheck) {
        Write-Error "BACKEND_URL belum diatur di backend/.env. Isi BACKEND_URL atau berikan -PublicHealthUrl; gunakan -SkipPublicCheck hanya untuk pemeriksaan lokal."
        exit 1
    }
}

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

if ($CheckTailscale) {
    $tsCmd = Get-Command tailscale -ErrorAction SilentlyContinue
    $tsExe = if ($tsCmd) { $tsCmd.Source } elseif (Test-Path "C:\Program Files\Tailscale\tailscale.exe") { "C:\Program Files\Tailscale\tailscale.exe" } else { $null }
    if (-not $tsExe) {
        Write-Warning "[FAIL] Tailscale CLI tidak ditemukan."
        $failures++
    } else {
        $tsStatus = (& $tsExe funnel status 2>&1) | Out-String
        if ($LASTEXITCODE -eq 0 -and ($tsStatus -match "Funnel on") -and ($tsStatus -notmatch "No serve config")) {
            Write-Host "[OK] Tailscale Funnel aktif."
        } else {
            Write-Warning "[FAIL] Tailscale Funnel belum aktif atau 'No serve config'."
            $failures++
        }
    }
}

if ($CheckCloudflareService) {
    Write-Warning "[DEPRECATED] Flag -CheckCloudflareService dipertahankan sebagai arsip lama; gunakan -CheckTailscale."
    $svc = Get-Service -Name "cloudflared" -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -eq "Running") {
        Write-Host "[OK] Windows Service 'cloudflared' aktif (StartType: $($svc.StartType))."
    } else {
        Write-Warning "[FAIL] Windows Service 'cloudflared' tidak aktif atau belum terpasang."
        $failures++
    }
}

if (-not $SkipPublicCheck) {
    if (-not (Invoke-HealthWithRetry -Url $PublicHealthUrl -Label "Tailscale Funnel HTTPS" -TimeoutSec 8)) {
        $failures++
    }
}

if ($failures -gt 0) {
    Write-Error "Health check selesai dengan $failures kegagalan."
    exit 1
}

Write-Host "[PASS] Seluruh pemeriksaan kesehatan KOMETA lolos."
