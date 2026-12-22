<#
.SYNOPSIS
  Menghentikan hanya proses KOMETA yang dikelola oleh skrip (berdasarkan file PID).

.DESCRIPTION
  Tidak pernah menghentikan XAMPP MariaDB, Tailscale service, atau proses Python lain
  yang tidak tercatat di backend\logs\waitress.pid / celery.pid.
#>
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$LogDir = Join-Path $RepoRoot "backend\logs"

$targets = @(
    @{ Label = "Waitress Backend"; PidFile = (Join-Path $LogDir "waitress.pid"); AllowedNames = @("python", "python3", "pythonw", "waitress-serve") },
    @{ Label = "Celery Worker";    PidFile = (Join-Path $LogDir "celery.pid");   AllowedNames = @("python", "python3", "celery") }
)

$stoppedAny = $false
foreach ($t in $targets) {
    $pidFile = $t.PidFile
    if (-not (Test-Path $pidFile)) {
        Write-Host "[INFO] $($t.Label): tidak ada file PID aktif ($pidFile)."
        continue
    }
    $rawPid = (Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($rawPid -and ($rawPid.Trim() -match '^\d+$')) {
        $targetPid = [int]$rawPid.Trim()
        $proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
        if ($proc) {
            $nameLower = $proc.ProcessName.ToLowerInvariant()
            $allowed = $false
            foreach ($a in $t.AllowedNames) {
                if ($nameLower -like "*$a*") { $allowed = $true; break }
            }
            if ($allowed) {
                Stop-Process -Id $targetPid -Force
                Write-Host "[OK] $($t.Label) dihentikan (PID $targetPid, $($proc.ProcessName))."
                $stoppedAny = $true
            } else {
                Write-Warning "[SKIP] PID $targetPid bukan proses yang dikelola KOMETA ($($proc.ProcessName)); tidak dihentikan."
            }
        } else {
            Write-Host "[INFO] $($t.Label): PID $targetPid sudah tidak berjalan."
        }
    }
    Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}

if (-not $stoppedAny) {
    Write-Host "[KOMETA] Tidak ada proses aktif yang perlu dihentikan."
} else {
    Write-Host "[PASS] Seluruh proses yang dikelola skrip KOMETA telah dihentikan."
}
