param(
    [switch]$Background,
    [switch]$WithCelery,
    [switch]$SkipMigrateCheck,
    [string]$BindHost = "127.0.0.1",
    [int]$Port = 8000,
    [int]$Threads = 8,
    [int]$MaxRetries = 5,
    [int]$RetryDelaySeconds = 3
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$BackendDir = Join-Path $RepoRoot "backend"
$LogDir = Join-Path $BackendDir "logs"
$PidFile = Join-Path $LogDir "waitress.pid"
$CeleryPidFile = Join-Path $LogDir "celery.pid"
$EnvFile = Join-Path $BackendDir ".env"

if (-not (Test-Path $BackendDir)) {
    Write-Error "Direktori backend tidak ditemukan di $BackendDir"
    exit 1
}

if (-not (Test-Path $EnvFile)) {
    Write-Error "File $EnvFile tidak ditemukan. Salin backend\.env.example ke backend\.env dan lengkapi konfigurasi terlebih dahulu."
    exit 1
}

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"
$PythonExe = if (Test-Path $VenvPython) { $VenvPython } else { "python" }

function Test-TcpPort {
    param([string]$HostName, [int]$TargetPort, [int]$TimeoutMs = 2000)
    $tcp = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $tcp.BeginConnect($HostName, $TargetPort, $null, $null)
        $connected = $iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)
        return ($connected -and $tcp.Connected)
    } catch {
        return $false
    } finally {
        $tcp.Close()
    }
}

$cfg = @{}
Get-Content $EnvFile | ForEach-Object {
    if ($_ -match '^\s*([^#=]+?)\s*=\s*(.*)\s*$') {
        $cfg[$matches[1].Trim()] = $matches[2].Trim().Trim('"').Trim("'")
    }
}

$DbHost = if ($env:DB_HOST) { $env:DB_HOST } elseif ($cfg["DB_HOST"]) { $cfg["DB_HOST"] } else { "127.0.0.1" }
$DbPort = if ($env:DB_PORT) { [int]$env:DB_PORT } elseif ($cfg["DB_PORT"]) { [int]$cfg["DB_PORT"] } else { 3307 }

# 1. Pastikan XAMPP MariaDB aktif di ${DbHost}:${DbPort} dengan mekanisme retry
$dbReady = $false
for ($attempt = 1; $attempt -le $MaxRetries; $attempt++) {
    if (Test-TcpPort -HostName $DbHost -TargetPort $DbPort) {
        $dbReady = $true
        break
    }
    Write-Warning "[KOMETA] MariaDB ${DbHost}:${DbPort} belum merespons (percobaan $attempt/$MaxRetries)..."
    Start-Sleep -Seconds $RetryDelaySeconds
}
if (-not $dbReady) {
    Write-Error "MariaDB pada ${DbHost}:${DbPort} tidak aktif setelah $MaxRetries percobaan. Jalankan MySQL/MariaDB di XAMPP Control Panel terlebih dahulu."
    exit 1
}

$env:DJANGO_SETTINGS_MODULE = "config.settings.production"

Push-Location $BackendDir
try {
    # 2. Validasi koneksi & versi minimum MariaDB 10.11 sebelum Django dijalankan
    & $PythonExe (Join-Path $BackendDir "scripts\check_mariadb.py")
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Preflight validasi MariaDB 10.11 gagal. Periksa backend/.env dan database kometa_db."
        exit $LASTEXITCODE
    }

    # 3. Django system check & migration check
    & $PythonExe manage.py check --database default
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    if (-not $SkipMigrateCheck) {
        & $PythonExe manage.py migrate --check
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Terdapat migrasi tertunda. Jalankan: $PythonExe manage.py migrate"
            exit $LASTEXITCODE
        }
    }

    if ($WithCelery) {
        if ($Background) {
            $celProc = Start-Process -FilePath $PythonExe `
                -ArgumentList @("-m", "celery", "-A", "config", "worker", "-l", "info", "--pool=solo") `
                -WorkingDirectory $BackendDir `
                -RedirectStandardOutput (Join-Path $LogDir "celery.out.log") `
                -RedirectStandardError (Join-Path $LogDir "celery.err.log") `
                -PassThru -WindowStyle Hidden
            Set-Content -Path $CeleryPidFile -Value $celProc.Id
            Write-Host "[KOMETA] Celery worker berjalan (PID $($celProc.Id))."
        } else {
            Write-Warning "Gunakan -Background untuk menjalankan Celery sekaligus Waitress, atau jalankan Celery di terminal terpisah: python -m celery -A config worker -l info --pool=solo"
        }
    }

    # 4. Jalankan Waitress WSGI Server pada 127.0.0.1:8000
    $WaitressArgs = @(
        "-m", "waitress",
        "--host=$BindHost",
        "--port=$Port",
        "--threads=$Threads",
        "config.wsgi:application"
    )

    if ($Background) {
        if (Test-Path $PidFile) {
            $oldPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
            if ($oldPid -and (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {
                Write-Error "Waitress sudah berjalan (PID $oldPid). Jalankan stop-backend.ps1 terlebih dahulu."
                exit 1
            }
        }
        $proc = Start-Process -FilePath $PythonExe `
            -ArgumentList $WaitressArgs `
            -WorkingDirectory $BackendDir `
            -RedirectStandardOutput (Join-Path $LogDir "waitress.out.log") `
            -RedirectStandardError (Join-Path $LogDir "waitress.err.log") `
            -PassThru -WindowStyle Hidden
        Set-Content -Path $PidFile -Value $proc.Id

        # 5. Verifikasi health check lokal dengan retry
        $localUrl = "http://${BindHost}:${Port}/api/health/"
        $healthy = $false
        for ($i = 1; $i -le $MaxRetries; $i++) {
            Start-Sleep -Seconds $RetryDelaySeconds
            try {
                $resp = Invoke-RestMethod -Uri $localUrl -Method Get -TimeoutSec 5
                if ($resp.status -eq "ok" -and $resp.database -eq $true) {
                    $healthy = $true
                    Write-Host "[OK] Waitress Django berjalan di http://${BindHost}:${Port} (PID $($proc.Id)) · Health Check OK."
                    break
                }
            } catch {
                Write-Warning "[KOMETA] Menunggu health check lokal ($i/$MaxRetries)..."
            }
        }
        if (-not $healthy) {
            Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
            Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
            Write-Error "Health check lokal $localUrl gagal setelah $MaxRetries percobaan. Periksa $LogDir\waitress.err.log."
            exit 1
        }
    } else {
        Write-Host "[KOMETA] Menjalankan Waitress Django di http://${BindHost}:${Port} (tekan Ctrl+C untuk berhenti)..."
        & $PythonExe @WaitressArgs
    }
} finally {
    Pop-Location
}
