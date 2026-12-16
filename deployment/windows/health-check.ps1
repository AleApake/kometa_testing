param(
    [string]$LocalHealthUrl = "http://127.0.0.1:8000/api/health/",
    [string]$PublicHealthUrl = "https://api.kometa.DOMAIN-UTAMA/api/health/",
    [string]$DbHost = "127.0.0.1",
    [int]$DbPort = 3306,
    [switch]$CheckRedis,
    [switch]$SkipPublicCheck
)

$ErrorActionPreference = "Stop"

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

$failures = 0

Write-Host "=== KOMETA Production Health Check ==="
if (Test-TcpPort -HostName $DbHost -Port $DbPort) {
    Write-Host "[OK] MariaDB (${DbHost}:${DbPort}) terbuka."
} else {
    Write-Warning "[FAIL] MariaDB (${DbHost}:${DbPort}) tidak aktif."
    $failures++
}

if ($CheckRedis) {
    if (Test-TcpPort -HostName "127.0.0.1" -Port 6379) {
        Write-Host "[OK] Redis (127.0.0.1:6379) terbuka."
    } else {
        Write-Warning "[FAIL] Redis (127.0.0.1:6379) tidak aktif."
        $failures++
    }
}

try {
    $localResp = Invoke-RestMethod -Uri $LocalHealthUrl -Method Get -TimeoutSec 5
    if ($localResp.status -eq "ok" -and $localResp.database -eq $true) {
        Write-Host "[OK] Waitress Django ($LocalHealthUrl): status=$($localResp.status), engine=$($localResp.engine)"
    } else {
        Write-Warning "[FAIL] Waitress Django ($LocalHealthUrl) mengembalikan status tidak sehat."
        $failures++
    }
} catch {
    Write-Warning "[FAIL] Tidak dapat menjangkau Waitress Django di $LocalHealthUrl : $($_.Exception.Message)"
    $failures++
}

if (-not $SkipPublicCheck) {
    try {
        $pubResp = Invoke-RestMethod -Uri $PublicHealthUrl -Method Get -TimeoutSec 8
        if ($pubResp.status -eq "ok" -and $pubResp.database -eq $true) {
            Write-Host "[OK] Cloudflare Tunnel ($PublicHealthUrl): status=$($pubResp.status)"
        } else {
            Write-Warning "[FAIL] Cloudflare Tunnel ($PublicHealthUrl) mengembalikan status tidak sehat."
            $failures++
        }
    } catch {
        Write-Warning "[FAIL] Endpoint publik ($PublicHealthUrl) belum dapat diakses: $($_.Exception.Message)"
        $failures++
    }
}

if ($failures -gt 0) {
    Write-Error "Health check selesai dengan $failures kegagalan."
    exit 1
}

Write-Host "[PASS] Seluruh pemeriksaan kesehatan KOMETA lolos."
