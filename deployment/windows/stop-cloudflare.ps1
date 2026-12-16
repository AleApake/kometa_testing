param(
    [switch]$IncludeService
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$PidFile = Join-Path $RepoRoot "backend\logs\cloudflared.pid"

if (Test-Path $PidFile) {
    $rawPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1).Trim()
    if ($rawPid -match '^\d+$') {
        $proc = Get-Process -Id ([int]$rawPid) -ErrorAction SilentlyContinue
        if ($proc) {
            Stop-Process -Id $proc.Id -Force
            Write-Host "[KOMETA] Proses cloudflared dihentikan (PID $($proc.Id))."
        }
    }
    Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}

if ($IncludeService) {
    $svc = Get-Service -Name "cloudflared" -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -eq "Running") {
        Stop-Service -Name "cloudflared" -Force
        Write-Host "[KOMETA] Windows Service 'cloudflared' dihentikan."
    }
}

Get-Process -Name "cloudflared" -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-Process -Id $_.Id -Force
    Write-Host "[KOMETA] Proses cloudflared dihentikan (PID $($_.Id))."
}

Write-Host "[KOMETA] Cloudflare Tunnel dihentikan."
