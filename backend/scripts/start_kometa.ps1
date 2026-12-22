<#
.SYNOPSIS
  Startup orchestrator backend KOMETA (Python + Django 5.2 + Waitress + XAMPP MariaDB 10.11).

.DESCRIPTION
  Urutan aman:
    1. Validasi keberadaan file backend/.env dan konfigurasi DB_HOST/DB_PORT (default 3307).
    2. Deteksi & aktivasi virtual environment backend\.venv (atau fallback python).
    3. Validasi TCP dan versi minimum XAMPP MariaDB 10.11 melalui scripts\check_mariadb.py.
    4. Pastikan port target (default 8000) tidak sedang dipakai proses lain.
    5. Pastikan paket waitress tersedia, lalu jalankan Django check & migrate --check.
    6. Jalankan Waitress WSGI pada 127.0.0.1:8000 (foreground atau -Background).
    7. Verifikasi endpoint lokal http://127.0.0.1:8000/api/health/ dengan mekanisme retry.

.NOTES
  Skrip ini TIDAK PERNAH mencetak nilai rahasia dari backend/.env (DB_PASSWORD, DJANGO_SECRET_KEY,
  JWT_SECRET, QR_HMAC_SECRET, SMTP_PASS) dan tidak pernah mengekspos MariaDB (port 3307) ke publik.
#>
param(
    [switch]$Background,
    [switch]$SkipMigrateCheck,
    [switch]$SkipHealthCheck,
    [string]$BindHost = "127.0.0.1",
    [int]$Port = 8000,
    [int]$Threads = 8,
    [int]$MaxRetries = 6,
    [int]$RetryDelaySeconds = 2
)

$ErrorActionPreference = "Stop"

$ScriptDir = $PSScriptRoot
$BackendDir = (Resolve-Path (Join-Path $ScriptDir "..")).Path
$EnvFile = Join-Path $BackendDir ".env"
$VenvDir = Join-Path $BackendDir ".venv"
$VenvActivate = Join-Path $VenvDir "Scripts\Activate.ps1"
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"
$LogDir = Join-Path $BackendDir "logs"
$PidFile = Join-Path $LogDir "waitress.pid"

function Read-DotEnvSafe {
    param([string]$Path)
    $map = @{}
    if (-not (Test-Path $Path)) { return $map }
    foreach ($line in Get-Content $Path) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
        if ($trimmed -match '^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
            $k = $matches[1].Trim()
            $v = $matches[2].Trim()
            if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
                if ($v.Length -ge 2) { $v = $v.Substring(1, $v.Length - 2) }
            }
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

Write-Host "=== KOMETA Backend Startup (Django 5.2 + Waitress + MariaDB) ==="

# 1. Verifikasi backend/.env
if (-not (Test-Path $EnvFile)) {
    Write-Host "[ERROR] File $EnvFile tidak ditemukan." -ForegroundColor Red
    Write-Host "        Salin template terlebih dahulu: Copy-Item backend\.env.example backend\.env"
    Write-Host "        Lalu isi DB_PASSWORD, DJANGO_SECRET_KEY, JWT_SECRET, QR_HMAC_SECRET, FRONTEND_URL, dan BACKEND_URL."
    exit 1
}

$cfg = Read-DotEnvSafe -Path $EnvFile
$DbHost = if ($env:DB_HOST) { $env:DB_HOST } elseif ($cfg["DB_HOST"]) { $cfg["DB_HOST"] } else { "127.0.0.1" }
$DbPort = if ($env:DB_PORT) { [int]$env:DB_PORT } elseif ($cfg["DB_PORT"]) { [int]$cfg["DB_PORT"] } else { 3307 }
$DbName = if ($env:DB_NAME) { $env:DB_NAME } elseif ($cfg["DB_NAME"]) { $cfg["DB_NAME"] } else { "kometa_db" }
$DbUser = if ($env:DB_USER) { $env:DB_USER } elseif ($cfg["DB_USER"]) { $cfg["DB_USER"] } else { "kometa_django" }
$BackendUrl = if ($env:BACKEND_URL) { $env:BACKEND_URL } elseif ($cfg["BACKEND_URL"]) { $cfg["BACKEND_URL"] } else { "" }

$missingVars = @()
foreach ($reqKey in @("DJANGO_SECRET_KEY", "JWT_SECRET", "QR_HMAC_SECRET", "DB_PASSWORD")) {
    $val = if ([Environment]::GetEnvironmentVariable($reqKey)) { [Environment]::GetEnvironmentVariable($reqKey) } else { $cfg[$reqKey] }
    if (-not $val -or $val -match '^replace-with-') {
        $missingVars += $reqKey
    }
}
if ($missingVars.Count -gt 0) {
    Write-Host "[WARN] Variabel wajib di backend\.env belum diganti dari nilai contoh: $($missingVars -join ', ')" -ForegroundColor Yellow
}
if (-not $BackendUrl) {
    Write-Host "[ERROR] BACKEND_URL belum diisi di backend\.env (contoh: BACKEND_URL=https://<hostname-funnel-anda>.ts.net)." -ForegroundColor Red
    exit 1
}
Write-Host "[OK] Konfigurasi .env terbaca (DB=${DbHost}:${DbPort}/${DbName}, USER=${DbUser}, BACKEND_URL=${BackendUrl})."

# 2. Deteksi & aktivasi Python / .venv
$PythonExe = $null
if (Test-Path $VenvPython) {
    if (Test-Path $VenvActivate) {
        try { . $VenvActivate } catch {
            Write-Host "[WARN] Gagal menjalankan Activate.ps1 (cek ExecutionPolicy); memakai $VenvPython langsung." -ForegroundColor Yellow
        }
    }
    $PythonExe = $VenvPython
    Write-Host "[OK] Virtual environment aktif: $PythonExe"
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
    $PythonExe = (Get-Command python).Source
    Write-Host "[WARN] backend\.venv tidak ditemukan; memakai Python sistem: $PythonExe" -ForegroundColor Yellow
} else {
    Write-Host "[ERROR] Python tidak ditemukan. Pasang Python 3.11+ dan buat virtualenv di backend\.venv." -ForegroundColor Red
    exit 1
}

$pyVer = & $PythonExe -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')"
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Tidak dapat menjalankan Python di $PythonExe" -ForegroundColor Red
    exit 1
}
Write-Host "[OK] Python versi $pyVer terdeteksi."

# 3. Verifikasi MariaDB pada DB_HOST:DB_PORT
if ($DbPort -eq $Port) {
    Write-Host "[ERROR] Port aplikasi ($Port) tidak boleh sama dengan DB_PORT ($DbPort)." -ForegroundColor Red
    exit 1
}

Write-Host "[1/5] Memeriksa konektivitas MariaDB di ${DbHost}:${DbPort}..."
$dbReachable = $false
for ($i = 1; $i -le $MaxRetries; $i++) {
    if (Test-TcpPort -HostName $DbHost -TargetPort $DbPort) {
        $dbReachable = $true
        break
    }
    Write-Host "[WAIT] MariaDB ${DbHost}:${DbPort} belum merespons ($i/$MaxRetries)..." -ForegroundColor Yellow
    Start-Sleep -Seconds $RetryDelaySeconds
}
if (-not $dbReachable) {
    Write-Host "[ERROR] MariaDB pada ${DbHost}:${DbPort} tidak dapat dijangkau." -ForegroundColor Red
    Write-Host "        Pastikan MySQL/MariaDB di XAMPP Control Panel aktif dan my.ini menggunakan port=${DbPort}."
    exit 1
}

Push-Location $BackendDir
try {
    $env:DJANGO_SETTINGS_MODULE = "config.settings.production"

    & $PythonExe (Join-Path $BackendDir "scripts\check_mariadb.py")
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Validasi versi MariaDB 10.11 / akses database '$DbName' gagal." -ForegroundColor Red
        Write-Host "        Periksa DB_USER, DB_PASSWORD, DB_PORT=${DbPort} di backend\.env dan status XAMPP."
        exit $LASTEXITCODE
    }

    # 4. Pastikan paket waitress terpasang & port 8000 tersedia
    Write-Host "[2/5] Memeriksa paket waitress dan ketersediaan port ${BindHost}:${Port}..."
    & $PythonExe -c "import waitress" 2>$null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Paket 'waitress' belum terpasang di environment ini." -ForegroundColor Red
        Write-Host "        Jalankan: $PythonExe -m pip install -r backend\requirements.txt"
        exit 1
    }

    if (Test-TcpPort -HostName $BindHost -TargetPort $Port -TimeoutMs 1000) {
        $ownerMsg = ""
        try {
            $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($conn -and $conn.OwningProcess) {
                $procInfo = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
                $ownerMsg = " (PID $($conn.OwningProcess)$(if ($procInfo) { ", $($procInfo.ProcessName)" }))"
            }
        } catch {
            $ownerMsg = ""
        }
        Write-Host "[ERROR] Port ${BindHost}:${Port} sudah digunakan proses lain${ownerMsg}." -ForegroundColor Red
        Write-Host "        Hentikan proses sebelumnya (contoh: .\deployment\windows\stop-backend.ps1 atau Stop-Process -Id <PID>)."
        exit 1
    }

    # 5. Django system check & migration check
    Write-Host "[3/5] Menjalankan Django check (--database default)..."
    & $PythonExe manage.py check --database default
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Django system check gagal. Periksa pesan error di atas." -ForegroundColor Red
        exit $LASTEXITCODE
    }

    if (-not $SkipMigrateCheck) {
        Write-Host "[4/5] Memeriksa status migrasi Django (migrate --check)..."
        & $PythonExe manage.py migrate --check
        if ($LASTEXITCODE -ne 0) {
            Write-Host "[ERROR] Terdapat migrasi database yang belum diterapkan." -ForegroundColor Red
            Write-Host "        Jalankan: $PythonExe manage.py migrate"
            exit $LASTEXITCODE
        }
    } else {
        Write-Host "[4/5] migrate --check dilewati (-SkipMigrateCheck)."
    }

    # 6. Jalankan Waitress WSGI Server
    New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
    $WaitressArgs = @(
        "-m", "waitress",
        "--host=$BindHost",
        "--port=$Port",
        "--threads=$Threads",
        "config.wsgi:application"
    )
    $localHealthUrl = "http://${BindHost}:${Port}/api/health/"

    if ($Background) {
        Write-Host "[5/5] Menjalankan Waitress Django di background pada http://${BindHost}:${Port}..."
        $proc = Start-Process -FilePath $PythonExe `
            -ArgumentList $WaitressArgs `
            -WorkingDirectory $BackendDir `
            -RedirectStandardOutput (Join-Path $LogDir "waitress.out.log") `
            -RedirectStandardError (Join-Path $LogDir "waitress.err.log") `
            -PassThru -WindowStyle Hidden
        Set-Content -Path $PidFile -Value $proc.Id

        if (-not $SkipHealthCheck) {
            $healthy = $false
            for ($i = 1; $i -le $MaxRetries; $i++) {
                Start-Sleep -Seconds $RetryDelaySeconds
                try {
                    $resp = Invoke-RestMethod -Uri $localHealthUrl -Method Get -TimeoutSec 5
                    if ($resp.status -eq "ok" -and $resp.database -eq $true) {
                        Write-Host "[OK] Waitress aktif (PID $($proc.Id)) · ${localHealthUrl} -> status=$($resp.status), database=$($resp.database)" -ForegroundColor Green
                        $healthy = $true
                        break
                    }
                } catch {
                    Write-Host "[WAIT] Menunggu ${localHealthUrl} ($i/$MaxRetries)..." -ForegroundColor Yellow
                }
            }
            if (-not $healthy) {
                Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
                Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
                Write-Host "[ERROR] Health check lokal gagal setelah $MaxRetries percobaan." -ForegroundColor Red
                Write-Host "        Periksa log: $LogDir\waitress.err.log"
                exit 1
            }
        } else {
            Write-Host "[OK] Waitress dijalankan di background (PID $($proc.Id))." -ForegroundColor Green
        }
    } else {
        Write-Host "[5/5] Menjalankan Waitress Django di http://${BindHost}:${Port} (Ctrl+C untuk berhenti)..." -ForegroundColor Green
        Write-Host "      Setelah aktif, uji dari terminal lain: Invoke-RestMethod $localHealthUrl"
        & $PythonExe @WaitressArgs
    }
} finally {
    Pop-Location
}
