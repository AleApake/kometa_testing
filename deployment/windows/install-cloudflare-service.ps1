param(
    [string]$ConfigPath = (Join-Path $env:USERPROFILE ".cloudflared\config.yml")
)

$ErrorActionPreference = "Stop"

$IsAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $IsAdmin) {
    Write-Error "Skrip ini harus dijalankan sebagai Administrator (Run PowerShell as Administrator)."
    exit 1
}

$Cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
if (-not $Cloudflared) {
    Write-Error "cloudflared tidak ditemukan di PATH. Pasang dengan: winget install --id Cloudflare.cloudflared"
    exit 1
}

if (-not (Test-Path $ConfigPath)) {
    Write-Error "File konfigurasi $ConfigPath tidak ditemukan. Salin deployment\cloudflare\tunnel-config.example.yml dan isi UUID tunnel terlebih dahulu."
    exit 1
}

$cfgRaw = Get-Content $ConfigPath -Raw
if ($cfgRaw -match "REPLACE_WITH_TUNNEL_UUID") {
    Write-Error "Konfigurasi $ConfigPath masih berisi placeholder REPLACE_WITH_TUNNEL_UUID."
    exit 1
}

$SystemConfigDir = Join-Path $env:ProgramData "cloudflared"
New-Item -ItemType Directory -Force -Path $SystemConfigDir | Out-Null
$SystemConfigPath = Join-Path $SystemConfigDir "config.yml"
Copy-Item -Path $ConfigPath -Destination $SystemConfigPath -Force

$existingSvc = Get-Service -Name "cloudflared" -ErrorAction SilentlyContinue
if ($existingSvc) {
    Write-Host "[KOMETA] Service 'cloudflared' sudah terdaftar. Memulai ulang service..."
    Restart-Service -Name "cloudflared"
} else {
    & $Cloudflared.Source --config $SystemConfigPath service install
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Start-Service -Name "cloudflared"
}

Get-Service -Name "cloudflared" | Format-Table Name, Status, StartType
Write-Host "[KOMETA] Cloudflare Named Tunnel Service aktif."
