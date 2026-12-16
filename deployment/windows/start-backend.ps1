param(
    [switch]$Background,
    [switch]$WithCelery,
    [switch]$SkipMigrateCheck,
    [string]$BindHost = "127.0.0.1",
    [int]$Port = 8000,
    [int]$Threads = 8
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

# Pastikan XAMPP MariaDB aktif di 127.0.0.1:3306 sebelum Django/Waitress dijalankan
$tcp = New-Object System.Net.Sockets.TcpClient
try {
    $iar = $tcp.BeginConnect("127.0.0.1", 3306, $null, $null)
    $connected = $iar.AsyncWaitHandle.WaitOne(2000, $false)
    if (-not $connected -or -not $tcp.Connected) {
        Write-Error "MariaDB pada 127.0.0.1:3306 tidak aktif. Jalankan MySQL/MariaDB di XAMPP Control Panel terlebih dahulu."
        exit 1
    }
} finally {
    $tcp.Close()
}

$env:DJANGO_SETTINGS_MODULE = "config.settings.production"

Push-Location $BackendDir
try {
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

    $WaitressArgs = @(
        "-m", "waitress",
        "--host=$BindHost",
        "--port=$Port",
        "--threads=$Threads",
        "config.wsgi:application"
    )

    if ($Background) {
        if (Test-Path $PidFile) {
            $oldPid = Get-Content $PidFile -ErrorAction SilentlyContinue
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
        Write-Host "[KOMETA] Waitress berjalan di http://${BindHost}:${Port} (PID $($proc.Id)). Log: $LogDir"
    } else {
        Write-Host "[KOMETA] Menjalankan Waitress Django di http://${BindHost}:${Port} (tekan Ctrl+C untuk berhenti)..."
        & $PythonExe @WaitressArgs
    }
} finally {
    Pop-Location
}
