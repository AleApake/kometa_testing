param(
    [Parameter(Mandatory = $true)]
    [string]$SqlFile,
    [string]$ConfirmText = "",
    [string]$MysqlPath = "C:\xampp\mysql\bin\mysql.exe"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $SqlFile)) {
    Write-Error "File SQL backup tidak ditemukan: $SqlFile"
    exit 1
}

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$EnvFile = Join-Path $RepoRoot "backend\.env"

if (-not (Test-Path $MysqlPath)) {
    $cmd = Get-Command mysql -ErrorAction SilentlyContinue
    if ($cmd) {
        $MysqlPath = $cmd.Source
    } else {
        Write-Error "mysql.exe tidak ditemukan di $MysqlPath ataupun PATH."
        exit 1
    }
}

$cfg = @{}
if (Test-Path $EnvFile) {
    Get-Content $EnvFile | ForEach-Object {
        if ($_ -match '^\s*([^#=]+?)\s*=\s*(.*)\s*$') {
            $cfg[$matches[1].Trim()] = $matches[2].Trim().Trim('"')
        }
    }
}

$DbName = if ($env:DB_NAME) { $env:DB_NAME } elseif ($cfg["DB_NAME"]) { $cfg["DB_NAME"] } else { "kometa_db" }
$DbUser = if ($env:DB_USER) { $env:DB_USER } elseif ($cfg["DB_USER"]) { $cfg["DB_USER"] } else { "kometa_django" }
$DbHost = if ($env:DB_HOST) { $env:DB_HOST } elseif ($cfg["DB_HOST"]) { $cfg["DB_HOST"] } else { "127.0.0.1" }
$DbPort = if ($env:DB_PORT) { $env:DB_PORT } elseif ($cfg["DB_PORT"]) { $cfg["DB_PORT"] } else { "3307" }
$DbPass = if ($env:DB_PASSWORD) { $env:DB_PASSWORD } else { $cfg["DB_PASSWORD"] }

if ($ConfirmText -ne "RESTORE-KOMETA") {
    $typed = Read-Host "PERINGATAN: Operasi ini akan menimpa data pada database '$DbName'. Ketik RESTORE-KOMETA untuk melanjutkan"
    if ($typed -ne "RESTORE-KOMETA") {
        Write-Warning "Restore dibatalkan oleh pengguna."
        exit 1
    }
}

$prevPwd = $env:MYSQL_PWD
if ($DbPass) { $env:MYSQL_PWD = $DbPass }

try {
    Get-Content -Path $SqlFile -Raw -Encoding UTF8 | & $MysqlPath "--host=$DbHost" "--port=$DbPort" "--user=$DbUser" --default-character-set=utf8mb4 $DbName
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Restore database gagal (exit code $LASTEXITCODE)."
        exit $LASTEXITCODE
    }
    Write-Host "[KOMETA] Restore database '$DbName' dari '$SqlFile' selesai."
} finally {
    if ($null -eq $prevPwd) {
        Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
    } else {
        $env:MYSQL_PWD = $prevPwd
    }
}
