<#
.SYNOPSIS
  Pemeriksaan prasyarat lokal KOMETA (read-only, tanpa mengubah sistem).

.DESCRIPTION
  Memeriksa:
    1. Keberadaan Python & virtual environment (backend\.venv).
    2. Dependensi utama backend (django, rest_framework, waitress, pymysql/MySQLdb).
    3. File konfigurasi backend\.env (tanpa mencetak secret).
    4. Koneksi TCP XAMPP MariaDB 10.11 pada DB_HOST:DB_PORT (default 127.0.0.1:3307).
    5. Ketersediaan Tailscale CLI dan status koneksinya (tanpa mengaktifkan Funnel).
#>
param(
    [string]$DbHost = "",
    [int]$DbPort = 0
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$BackendDir = Join-Path $RepoRoot "backend"
$EnvFile = Join-Path $BackendDir ".env"
$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"

function Read-DotEnvSafe {
    param([string]$Path)
    $map = @{}
    if (-not (Test-Path $Path)) { return $map }
    foreach ($line in Get-Content $Path) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
        if ($trimmed -match '^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
            $k = $matches[1].Trim()
            $v = $matches[2].Trim().Trim('"').Trim("'")
            $map[$k] = $v
        }
    }
    return $map
}

function Test-TcpPort {
    param([string]$HostName, [int]$TargetPort, [int]$TimeoutMs = 2000)
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect($HostName, $TargetPort, $null, $null)
        $ok = $iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)
        return ($ok -and $client.Connected)
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

$cfg = Read-DotEnvSafe -Path $EnvFile
if (-not $DbHost) {
    $DbHost = if ($env:DB_HOST) { $env:DB_HOST } elseif ($cfg["DB_HOST"]) { $cfg["DB_HOST"] } else { "127.0.0.1" }
}
if ($DbPort -le 0) {
    $DbPort = if ($env:DB_PORT) { [int]$env:DB_PORT } elseif ($cfg["DB_PORT"]) { [int]$cfg["DB_PORT"] } else { 3307 }
}

$failures = 0
Write-Host "=== KOMETA Prerequisites Check (Read-Only) ==="

# 1. Python
$PythonExe = $null
if (Test-Path $VenvPython) {
    $PythonExe = $VenvPython
    Write-Host "[OK] Python virtualenv ditemukan: $PythonExe"
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
    $PythonExe = (Get-Command python).Source
    Write-Warning "[WARN] backend\.venv belum ditemukan; menggunakan Python sistem: $PythonExe"
} else {
    Write-Warning "[FAIL] Python tidak ditemukan di PATH maupun backend\.venv."
    $failures++
}

if ($PythonExe) {
    $pyVer = & $PythonExe -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')" 2>$null
    if ($LASTEXITCODE -eq 0) {
        Write-Host "[OK] Versi Python: $pyVer"
    } else {
        Write-Warning "[FAIL] Gagal menjalankan Python ($PythonExe)."
        $failures++
    }

    # 2. Dependensi backend utama
    foreach ($mod in @("django", "rest_framework", "waitress")) {
        & $PythonExe -c "import $mod" 2>$null
        if ($LASTEXITCODE -eq 0) {
            Write-Host "[OK] Modul Python '$mod' tersedia."
        } else {
            Write-Warning "[FAIL] Modul Python '$mod' belum terpasang. Jalankan: pip install -r backend\requirements.txt"
            $failures++
        }
    }
    & $PythonExe -c "import MySQLdb" 2>$null
    if ($LASTEXITCODE -eq 0) {
        Write-Host "[OK] Driver MariaDB 'mysqlclient (MySQLdb)' tersedia."
    } else {
        & $PythonExe -c "import pymysql" 2>$null
        if ($LASTEXITCODE -eq 0) {
            Write-Host "[OK] Driver MariaDB 'PyMySQL' tersedia."
        } else {
            Write-Warning "[FAIL] Driver MariaDB (mysqlclient/PyMySQL) belum terpasang."
            $failures++
        }
    }
}

# 3. backend/.env (tanpa mencetak isi secret)
if (Test-Path $EnvFile) {
    Write-Host "[OK] File backend\.env ditemukan."
} else {
    Write-Warning "[FAIL] File backend\.env belum ada. Salin dari backend\.env.example terlebih dahulu."
    $failures++
}

# 4. XAMPP MariaDB pada DB_HOST:DB_PORT (default 127.0.0.1:3307)
if (Test-TcpPort -HostName $DbHost -TargetPort $DbPort) {
    Write-Host "[OK] Port MariaDB ${DbHost}:${DbPort} aktif dan dapat dijangkau."
} else {
    Write-Warning "[FAIL] Port MariaDB ${DbHost}:${DbPort} tidak dapat dijangkau. Nyalakan MySQL di XAMPP Control Panel."
    $failures++
}

# 5. Tailscale CLI & status (informatif, tidak mengubah sistem maupun mengaktifkan Funnel)
$tsCmd = Get-Command tailscale -ErrorAction SilentlyContinue
$tsExe = if ($tsCmd) { $tsCmd.Source } elseif (Test-Path "C:\Program Files\Tailscale\tailscale.exe") { "C:\Program Files\Tailscale\tailscale.exe" } else { $null }
if (-not $tsExe) {
    Write-Warning "[INFO] Tailscale CLI belum terpasang (wajib hanya saat akan mengaktifkan akses publik Funnel)."
} else {
    Write-Host "[OK] Tailscale CLI ditemukan: $tsExe"
    $tsRaw = & $tsExe status --json 2>$null
    if ($LASTEXITCODE -eq 0 -and $tsRaw) {
        try {
            $tsObj = $tsRaw | ConvertFrom-Json
            Write-Host "[INFO] Tailscale BackendState: $($tsObj.BackendState)"
            if ($tsObj.Self -and $tsObj.Self.DNSName) {
                $dns = ([string]$tsObj.Self.DNSName).TrimEnd(".")
                Write-Host "[INFO] Tailscale DNSName node lokal: $dns"
            }
        } catch {
            Write-Warning "[INFO] Output 'tailscale status --json' tidak dapat dibaca."
        }
    } else {
        Write-Warning "[INFO] Tailscale belum aktif atau belum login (Backend lokal tetap bisa diuji di 127.0.0.1:8000)."
    }
}

if ($failures -gt 0) {
    Write-Error "Pemeriksaan prasyarat selesai dengan $failures kendala."
    exit 1
}

Write-Host "[PASS] Seluruh prasyarat backend lokal siap."
