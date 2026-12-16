param(
    [string]$ConfigPath = (Join-Path $env:USERPROFILE ".cloudflared\config.yml")
)

$ErrorActionPreference = "Stop"

# 1. Verifikasi hak akses Administrator Windows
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

# 2. Verifikasi Path Config & Credentials File nyata
if (-not (Test-Path $ConfigPath)) {
    Write-Error "File konfigurasi $ConfigPath tidak ditemukan. Salin deployment\cloudflare\tunnel-config.example.yml dan isi UUID tunnel terlebih dahulu."
    exit 1
}

$cfgRaw = Get-Content $ConfigPath -Raw
if ($cfgRaw -match "REPLACE_WITH_TUNNEL_UUID" -or $cfgRaw -match "REPLACE_WITH_PATH_TO_TUNNEL_UUID") {
    Write-Error "Konfigurasi $ConfigPath masih berisi placeholder UUID/credentials. Lengkapi nilai tunnel asli dari akun Cloudflare Anda."
    exit 1
}
if ($cfgRaw -notmatch "api\.kometa\.") {
    Write-Warning "Hostname api.kometa.DOMAIN-UTAMA tidak terdeteksi di $ConfigPath. Pastikan ingress cocok dengan subdomain API Anda."
}

$credMatch = [regex]::Match($cfgRaw, '(?m)^\s*credentials-file:\s*(.+?)\s*$')
if (-not $credMatch.Success) {
    Write-Error "Baris 'credentials-file:' tidak ditemukan di $ConfigPath."
    exit 1
}
$CredPath = $credMatch.Groups[1].Value.Trim().Trim('"').Trim("'")
if (-not (Test-Path $CredPath)) {
    Write-Error "File credentials JSON tidak ditemukan di '$CredPath'."
    exit 1
}

# 3. Salin ke C:\ProgramData\cloudflared\config.yml & amankan Permissions (ACL)
$SystemConfigDir = Join-Path $env:ProgramData "cloudflared"
New-Item -ItemType Directory -Force -Path $SystemConfigDir | Out-Null
$SystemConfigPath = Join-Path $SystemConfigDir "config.yml"
$SystemCredPath = Join-Path $SystemConfigDir (Split-Path $CredPath -Leaf)

Copy-Item -Path $CredPath -Destination $SystemCredPath -Force
$UpdatedCfg = [regex]::Replace($cfgRaw, '(?m)^(\s*credentials-file:\s*).*$', "`$1$SystemCredPath")
Set-Content -Path $SystemConfigPath -Value $UpdatedCfg -Encoding UTF8

# Batasi izin hanya untuk Administrators dan SYSTEM (Permissions check)
& icacls $SystemConfigDir /inheritance:r /grant "Administrators:(OI)(CI)F" "SYSTEM:(OI)(CI)F" | Out-Null
& icacls $SystemConfigPath /inheritance:r /grant "Administrators:F" "SYSTEM:F" | Out-Null
& icacls $SystemCredPath /inheritance:r /grant "Administrators:F" "SYSTEM:F" | Out-Null

# 4. Install / Restart Windows Service & atur StartupType = Automatic + Recovery policy
$existingSvc = Get-Service -Name "cloudflared" -ErrorAction SilentlyContinue
if ($existingSvc) {
    Write-Host "[KOMETA] Service 'cloudflared' sudah terdaftar. Mengatur ulang dan memulai ulang..."
    if ($existingSvc.Status -eq "Running") {
        Stop-Service -Name "cloudflared" -Force
    }
    & sc.exe config cloudflared binPath= "`"$($Cloudflared.Source)`" --config `"$SystemConfigPath`" tunnel run" | Out-Null
} else {
    & $Cloudflared.Source --config $SystemConfigPath service install
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# Set Startup Type: Automatic dan Recovery Policy: restart otomatis saat gagal
& sc.exe config cloudflared start= auto | Out-Null
& sc.exe failure cloudflared reset= 86400 actions= restart/5000/restart/15000/restart/30000 | Out-Null

Start-Service -Name "cloudflared"
Start-Sleep -Seconds 2

# 5. Verifikasi Status, Startup Type, Recovery, & Path Config
$svc = Get-Service -Name "cloudflared"
if ($svc.Status -ne "Running") {
    Write-Error "Service 'cloudflared' gagal berjalan (Status: $($svc.Status)). Periksa Event Viewer Windows."
    exit 1
}

Write-Host "[OK] Status & StartupType Service:"
$svc | Format-Table Name, Status, StartType -AutoSize

Write-Host "[OK] Konfigurasi Binary & Path Config:"
& sc.exe qc cloudflared

Write-Host "[OK] Kebijakan Recovery Service:"
& sc.exe qfailure cloudflared

Write-Host "[OK] Permissions ACL ($SystemConfigPath):"
& icacls $SystemConfigPath

Write-Host "[PASS] Cloudflare Named Tunnel Windows Service terpasang, diamankan, dan aktif."
