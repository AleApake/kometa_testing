param(
    [string]$TunnelName = "kometa-backend",
    [string]$ConfigPath = (Join-Path $env:USERPROFILE ".cloudflared\config.yml"),
    [switch]$Background
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$LogDir = Join-Path $RepoRoot "backend\logs"
$PidFile = Join-Path $LogDir "cloudflared.pid"

$Cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
if (-not $Cloudflared) {
    Write-Error "cloudflared tidak ditemukan di PATH. Pasang dengan: winget install --id Cloudflare.cloudflared"
    exit 1
}

if (-not (Test-Path $ConfigPath)) {
    Write-Error "File konfigurasi tunnel tidak ditemukan di $ConfigPath. Salin deployment\cloudflare\tunnel-config.example.yml dan lengkapi UUID tunnel Anda."
    exit 1
}

$cfgRaw = Get-Content $ConfigPath -Raw
if ($cfgRaw -match "REPLACE_WITH_TUNNEL_UUID") {
    Write-Error "Konfigurasi $ConfigPath masih berisi placeholder REPLACE_WITH_TUNNEL_UUID. Lengkapi UUID tunnel terlebih dahulu."
    exit 1
}

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$Args = @("tunnel", "--config", $ConfigPath, "run", $TunnelName)

if ($Background) {
    $proc = Start-Process -FilePath $Cloudflared.Source `
        -ArgumentList $Args `
        -RedirectStandardOutput (Join-Path $LogDir "cloudflared.out.log") `
        -RedirectStandardError (Join-Path $LogDir "cloudflared.err.log") `
        -PassThru -WindowStyle Hidden
    Set-Content -Path $PidFile -Value $proc.Id
    Write-Host "[KOMETA] Cloudflare Named Tunnel '$TunnelName' berjalan di latar belakang (PID $($proc.Id))."
} else {
    Write-Host "[KOMETA] Menjalankan Cloudflare Named Tunnel '$TunnelName' (tekan Ctrl+C untuk berhenti)..."
    & $Cloudflared.Source @Args
}
