param(
    [int]$Port = 8000
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$LogDir = Join-Path $RepoRoot "backend\logs"
$PidFile = Join-Path $LogDir "waitress.pid"
$CeleryPidFile = Join-Path $LogDir "celery.pid"

function Stop-TrackedProcess {
    param([string]$Path, [string]$Label)
    if (Test-Path $Path) {
        $rawPid = (Get-Content $Path -ErrorAction SilentlyContinue | Select-Object -First 1).Trim()
        if ($rawPid -match '^\d+$') {
            $proc = Get-Process -Id ([int]$rawPid) -ErrorAction SilentlyContinue
            if ($proc) {
                Stop-Process -Id $proc.Id -Force
                Write-Host "[KOMETA] $Label dihentikan (PID $($proc.Id))."
            }
        }
        Remove-Item $Path -Force -ErrorAction SilentlyContinue
    }
}

Stop-TrackedProcess -Path $PidFile -Label "Waitress"
Stop-TrackedProcess -Path $CeleryPidFile -Label "Celery Worker"

# Bersihkan proses Python/Waitress lain yang masih mengikat port 8000 jika ada
try {
    $conns = Get-NetTCPConnection -LocalAddress "127.0.0.1" -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
        $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
        if ($p -and $p.ProcessName -match 'python|waitress') {
            Stop-Process -Id $p.Id -Force
            Write-Host "[KOMETA] Proses Waitress/Python pada port $Port dihentikan (PID $($p.Id))."
        }
    }
} catch {
    Write-Verbose "Get-NetTCPConnection tidak tersedia pada versi Windows ini."
}

Write-Host "[KOMETA] Backend selesai dihentikan."
