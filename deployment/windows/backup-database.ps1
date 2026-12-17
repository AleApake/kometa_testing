param(
    [string]$OutputDir,
    [string]$MysqldumpPath = "C:\xampp\mysql\bin\mysqldump.exe"
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$EnvFile = Join-Path $RepoRoot "backend\.env"
if (-not $OutputDir) {
    $OutputDir = Join-Path $RepoRoot "database\backups"
}

if (-not (Test-Path $MysqldumpPath)) {
    $cmd = Get-Command mysqldump -ErrorAction SilentlyContinue
    if ($cmd) {
        $MysqldumpPath = $cmd.Source
    } else {
        Write-Error "mysqldump.exe tidak ditemukan di $MysqldumpPath ataupun PATH."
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

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$OutFile = Join-Path $OutputDir "${DbName}_${Timestamp}.sql"

$prevPwd = $env:MYSQL_PWD
if ($DbPass) { $env:MYSQL_PWD = $DbPass }

try {
    & $MysqldumpPath "--host=$DbHost" "--port=$DbPort" "--user=$DbUser" `
        --single-transaction --routines --triggers --default-character-set=utf8mb4 `
        "--result-file=$OutFile" $DbName
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Backup database gagal (exit code $LASTEXITCODE)."
        exit $LASTEXITCODE
    }
    Write-Host "[KOMETA] Backup MariaDB berhasil disimpan ke: $OutFile"
} finally {
    if ($null -eq $prevPwd) {
        Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
    } else {
        $env:MYSQL_PWD = $prevPwd
    }
}
