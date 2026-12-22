<#
.SYNOPSIS
  Mengaktifkan dan memverifikasi Tailscale Funnel untuk backend Django KOMETA (http://127.0.0.1:8000).

.DESCRIPTION
  Langkah aman:
    1. Mengecek ketersediaan Tailscale CLI (`tailscale`).
    2. Mengecek status koneksi Tailscale (`tailscale status --json`) dan nama DNS perangkat sebenarnya.
    3. Memeriksa konfigurasi Serve/Funnel saat ini tanpa menimpa konfigurasi lain secara sembarangan.
    4. Mengaktifkan Tailscale Funnel menuju http://127.0.0.1:<TargetPort> (default 8000, BUKAN port 3307!).
    5. Membaca URL HTTPS Funnel aktual dari output CLI (tidak menebak domain & tidak menyimpan auth key).
    6. Memverifikasi kesehatan backend lokal dan endpoint publik <FunnelUrl>/api/health/.

.NOTES
  MariaDB (port 3307) TIDAK BOLEH diekspos melalui Tailscale Funnel.
  Autentikasi Tailscale dilakukan secara interaktif via `tailscale up` / Tailscale Desktop App.
#>
param(
    [int]$TargetPort = 8000,
    [switch]$ConfirmEnable,
    [switch]$ForceReplaceRoot,
    [switch]$SkipPublicCheck,
    [switch]$SkipLocalCheck,
    [int]$Retries = 5,
    [int]$RetryDelaySeconds = 2
)

$ErrorActionPreference = "Stop"

Write-Host "=== KOMETA Tailscale Funnel Setup & Verifikasi ==="

if ($TargetPort -eq 3307 -or $TargetPort -eq 3306) {
    Write-Host "[ERROR] DILARANG mengekspos port database MariaDB ($TargetPort) ke internet melalui Tailscale Funnel!" -ForegroundColor Red
    exit 1
}

# 1. Periksa Tailscale CLI
$tailscaleCmd = Get-Command tailscale -ErrorAction SilentlyContinue
if (-not $tailscaleCmd) {
    $fallbackPath = "C:\Program Files\Tailscale\tailscale.exe"
    if (Test-Path $fallbackPath) {
        $tailscaleExe = $fallbackPath
    } else {
        Write-Host "[ERROR] Tailscale CLI tidak ditemukan di PATH maupun '$fallbackPath'." -ForegroundColor Red
        Write-Host "        Pasang Tailscale untuk Windows dari https://tailscale.com/download/windows atau: winget install Tailscale.Tailscale"
        exit 1
    }
} else {
    $tailscaleExe = $tailscaleCmd.Source
}
Write-Host "[OK] Tailscale CLI ditemukan: $tailscaleExe"

# 2. Periksa status Tailscale (harus login & Running)
$statusRaw = & $tailscaleExe status --json 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Gagal membaca 'tailscale status --json'. Pastikan layanan Tailscale aktif dan sudah login." -ForegroundColor Red
    Write-Host "        Jalankan: tailscale up"
    exit 1
}

$statusObj = $null
try {
    $statusObj = $statusRaw | ConvertFrom-Json
} catch {
    Write-Host "[ERROR] Output 'tailscale status --json' tidak dapat diparsing." -ForegroundColor Red
    Write-Host "        Periksa status manual dengan perintah: tailscale status"
    exit 1
}

$backendState = [string]$statusObj.BackendState
if ($backendState -ne "Running") {
    Write-Host "[ERROR] Tailscale belum aktif (BackendState=$backendState)." -ForegroundColor Red
    Write-Host "        Jalankan aplikasi Tailscale atau perintah: tailscale up"
    exit 1
}

$dnsName = ""
if ($statusObj.Self -and $statusObj.Self.DNSName) {
    $dnsName = ([string]$statusObj.Self.DNSName).Trim().TrimEnd(".")
}
Write-Host "[OK] Tailscale aktif (BackendState=Running$(if ($dnsName) { ", DNSName=$dnsName" }))."

# 3. Verifikasi backend lokal (opsional namun sangat disarankan untuk menghindari 502 Bad Gateway)
$localHealthUrl = "http://127.0.0.1:${TargetPort}/api/health/"
if (-not $SkipLocalCheck) {
    try {
        $localResp = Invoke-RestMethod -Uri $localHealthUrl -Method Get -TimeoutSec 4
        if ($localResp.status -eq "ok") {
            Write-Host "[OK] Backend lokal merespons di $localHealthUrl (status=$($localResp.status))." -ForegroundColor Green
        } else {
            Write-Host "[WARN] Backend lokal merespons tetapi status=$($localResp.status)." -ForegroundColor Yellow
        }
    } catch {
        Write-Host "[WARN] Backend lokal belum merespons di $localHealthUrl." -ForegroundColor Yellow
        Write-Host "       Menyalakan Funnel tanpa Waitress aktif akan menyebabkan HTTP 502 Bad Gateway."
        Write-Host "       Jalankan terlebih dahulu: .\backend\scripts\start_kometa.ps1 -Background"
    }
}

# 4. Periksa konfigurasi Serve / Funnel saat ini agar tidak menimpa konfigurasi lain secara diam-diam
$funnelStatusText = (& $tailscaleExe funnel status 2>&1) | Out-String
$hasNoServeConfig = ($funnelStatusText -match "No serve config")
$alreadyProxyingTarget = ($funnelStatusText -match "(127\.0\.0\.1|localhost):${TargetPort}\b") -and ($funnelStatusText -match "Funnel on")

$needsEnable = $true
if ($alreadyProxyingTarget) {
    Write-Host "[OK] Tailscale Funnel sudah aktif mengarah ke http://127.0.0.1:${TargetPort}." -ForegroundColor Green
    $needsEnable = $false
} elseif (-not $hasNoServeConfig -and $funnelStatusText.Trim().Length -gt 0) {
    Write-Host "[WARN] Ditemukan konfigurasi Serve/Funnel yang sudah ada:" -ForegroundColor Yellow
    Write-Host $funnelStatusText.Trim()
    if (-not $ForceReplaceRoot -and ($funnelStatusText -match "https://" -and $funnelStatusText -match "proxy\s+http")) {
        Write-Host "[ERROR] Konfigurasi proxy lain sudah ada pada node ini." -ForegroundColor Red
        Write-Host "        Tinjau dengan 'tailscale serve status' atau jalankan ulang dengan -ForceReplaceRoot jika memang ingin mengganti root '/' ke port ${TargetPort}."
        exit 1
    }
}

# 5. Aktifkan Funnel di background menuju http://127.0.0.1:<TargetPort> (hanya dengan persetujuan eksplisit)
if ($needsEnable) {
    if (-not $ConfirmEnable) {
        Write-Host "[INFO] Tailscale Funnel belum diaktifkan (mode aman / read-only)." -ForegroundColor Yellow
        Write-Host "       Untuk mengaktifkan Funnel secara manual menuju 127.0.0.1:${TargetPort}, jalankan ulang dengan:"
        Write-Host "         .\backend\scripts\start_tailscale_funnel.ps1 -ConfirmEnable"
        Write-Host "       Atau langsung melalui CLI: tailscale funnel --bg ${TargetPort}"
        exit 0
    }
    Write-Host "[INFO] Mengaktifkan Tailscale Funnel (--bg ${TargetPort})..."
    $enableOut = (& $tailscaleExe funnel --bg $TargetPort 2>&1) | Out-String
    $enableExit = $LASTEXITCODE
    if ($enableOut.Trim()) {
        Write-Host $enableOut.Trim()
    }
    if ($enableExit -ne 0) {
        Write-Host "[ERROR] Gagal mengaktifkan Tailscale Funnel (exit code $enableExit)." -ForegroundColor Red
        Write-Host "        Kemungkinan penyebab:"
        Write-Host "        1. Fitur Funnel / HTTPS Certificates belum diaktifkan di Tailscale Admin Console:"
        Write-Host "           https://login.tailscale.com/admin/dns"
        Write-Host "        2. ACL tailnet belum mengizinkan nodeAttrs 'funnel'."
        Write-Host "        3. Versi Tailscale terlalu lama (jalankan 'tailscale update' atau perbarui aplikasi)."
        exit $enableExit
    }
    Start-Sleep -Seconds 2
}

# 6. Baca ulang status aktual dan ekstrak URL HTTPS Funnel (tanpa menebak!)
$afterStatus = (& $tailscaleExe funnel status 2>&1) | Out-String
Write-Host ""
Write-Host "--- Status Tailscale Funnel Aktual ---"
Write-Host $afterStatus.Trim()
Write-Host "---------------------------------------"

$funnelUrl = ""
if ($afterStatus -match '(https://[A-Za-z0-9.\-]+\.ts\.net(?::\d+)?)') {
    $funnelUrl = $matches[1].TrimEnd("/")
} elseif ($dnsName) {
    $funnelUrl = "https://$dnsName"
}

if (-not $funnelUrl) {
    Write-Host "[WARN] Tidak dapat membaca URL HTTPS Funnel otomatis dari output CLI." -ForegroundColor Yellow
    Write-Host "       Cek URL resmi dengan perintah berikut:"
    Write-Host "         tailscale funnel status"
    Write-Host "         tailscale status"
    Write-Host "       Atau buka Tailscale Admin Console: https://login.tailscale.com/admin/machines"
    exit 0
}

Write-Host "[OK] URL Publik Tailscale Funnel terdeteksi: $funnelUrl" -ForegroundColor Green
Write-Host "     Pastikan nilai berikut sesuai di backend\.env dan frontend config:"
Write-Host "       BACKEND_URL=$funnelUrl"
Write-Host "       API Base Frontend=${funnelUrl}/api"

# 7. Verifikasi endpoint publik <FunnelUrl>/api/health/
if (-not $SkipPublicCheck) {
    $publicHealthUrl = "${funnelUrl}/api/health/"
    Write-Host "[INFO] Memverifikasi endpoint publik $publicHealthUrl..."
    $ok = $false
    for ($i = 1; $i -le $Retries; $i++) {
        try {
            $resp = Invoke-RestMethod -Uri $publicHealthUrl -Method Get -TimeoutSec 10
            if ($resp.status -eq "ok" -and $resp.database -eq $true) {
                Write-Host "[PASS] Endpoint publik sehat: ${publicHealthUrl} -> status=$($resp.status), database=$($resp.database)" -ForegroundColor Green
                $ok = $true
                break
            } else {
                Write-Host "[WARN] Respons ${publicHealthUrl} belum sehat: status=$($resp.status), database=$($resp.database)" -ForegroundColor Yellow
            }
        } catch {
            Write-Host "[WAIT] Percobaan $i/$Retries ke $publicHealthUrl gagal: $($_.Exception.Message)" -ForegroundColor Yellow
            if ($i -lt $Retries) { Start-Sleep -Seconds $RetryDelaySeconds }
        }
    }
    if (-not $ok) {
        Write-Host "[ERROR] Verifikasi publik $publicHealthUrl gagal setelah $Retries percobaan." -ForegroundColor Red
        Write-Host "        Lihat panduan perbaikan di docs\TAILSCALE_TROUBLESHOOTING.md (502 / No serve config / Connection closed)."
        exit 1
    }
}
