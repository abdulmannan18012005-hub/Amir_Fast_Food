<#
.SYNOPSIS
  Amir Fast Food — Local Windows Docker Stack Backup Script for AWS EC2 Migration (Section 6)

.DESCRIPTION
  Creates a verified local backup OUTSIDE the Git repository before migrating to AWS EC2.
  Security & Reliability Guarantees:
    - Uses protected child-process environment (`ProcessStartInfo` + `docker exec -e REDISCLI_AUTH`)
      so secrets are NEVER passed in command-line arguments and NEVER printed.
    - Protects `.env.docker.backup` with restrictive Windows ACLs (`icacls /inheritance:r`,
      current user R,W only).
    - Does NOT stop local WAHA unless `-PauseWahaForConsistency` is explicitly passed.
    - If `-PauseWahaForConsistency` is passed, stops and restarts ONLY the `waha` service
      via explicit `docker compose -f ... --env-file ... stop waha` / `start waha` and
      verifies WAHA `/ping` and `default` session `WORKING` recovery.

.PARAMETER BackupRoot
  Destination parent directory OUTSIDE Git (default: D:\AmirFastFood_Backups\aws-migration)

.PARAMETER PauseWahaForConsistency
  Switch: briefly stops ONLY the local `waha` service (~5-10s) during WAHA volume archive,
  restarts ONLY `waha`, and verifies WAHA recovers to WORKING. Use ONLY right before migration.
#>
[CmdletBinding()]
param(
  [string]$BackupRoot = "D:\AmirFastFood_Backups\aws-migration",
  [switch]$PauseWahaForConsistency
)

$ErrorActionPreference = "Stop"

$ProjectRoot = "D:\5th Semester\Web Technologies\AMR Fast Food"
$LocalStackDir = Join-Path $ProjectRoot "infra\local-stack"
$LocalComposeFile = Join-Path $LocalStackDir "docker-compose.yml"
$EnvFile = Join-Path $LocalStackDir ".env.docker"

if (-not (Test-Path -LiteralPath $EnvFile)) {
  throw "Missing local environment file: $EnvFile"
}
if (-not (Test-Path -LiteralPath $LocalComposeFile)) {
  throw "Missing local compose file: $LocalComposeFile"
}

docker info *> $null
if ($LASTEXITCODE -ne 0) {
  throw "Docker Desktop is not running. Start Docker Desktop and wait for containers to be healthy, then re-run."
}

function Invoke-DockerBinaryToFile {
  param(
    [string[]]$Arguments,
    [string]$OutputPath,
    [hashtable]$ExtraEnv = @{}
  )
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = "docker"
  $escapedArgs = foreach ($a in $Arguments) {
    if ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' } else { $a }
  }
  $psi.Arguments = ($escapedArgs -join ' ')
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true

  foreach ($k in $ExtraEnv.Keys) {
    $psi.EnvironmentVariables[$k] = [string]$ExtraEnv[$k]
  }

  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  [void]$proc.Start()

  $stderrTask = $proc.StandardError.ReadToEndAsync()
  $fs = [System.IO.File]::Create($OutputPath)
  try {
    $proc.StandardOutput.BaseStream.CopyTo($fs)
  } finally {
    $fs.Dispose()
  }

  $proc.WaitForExit()
  $stderrText = $stderrTask.GetAwaiter().GetResult()
  $exitCode = $proc.ExitCode
  $proc.Dispose()

  if ($exitCode -ne 0) {
    throw "docker $($Arguments -join ' ') failed (exit=$exitCode): $stderrText"
  }
}

function Protect-SecretFileAcl {
  param([string]$FilePath)
  $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  & icacls $FilePath /inheritance:r /grant:r "${currentUser}:(R,W)" | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to apply restrictive Windows ACLs to $FilePath (icacls exit=$LASTEXITCODE)."
  }
}

$Timestamp = Get-Date -Format "yyyy-MM-dd_HHmmss"
$BackupDir = Join-Path $BackupRoot $Timestamp
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

Write-Host "=== Backup destination: $BackupDir ===" -ForegroundColor Cyan

# Read required settings silently (NEVER print secret values)
$PgUser = "amir_local"
$RedisPass = ""
$WahaApiKey = ""
foreach ($line in Get-Content -LiteralPath $EnvFile) {
  if ($line -match '^LOCAL_PG_USER=(.+)$') { $PgUser = $Matches[1].Trim() }
  if ($line -match '^REDIS_PASSWORD=(.+)$') { $RedisPass = $Matches[1].Trim() }
  if ($line -match '^WAHA_API_KEY=(.+)$') { $WahaApiKey = $Matches[1].Trim() }
}

if (-not $RedisPass) { throw "REDIS_PASSWORD not found in $EnvFile" }
if ($RedisPass -notmatch '^[A-Za-z0-9._~-]+$') {
  Write-Warning "Local REDIS_PASSWORD contains URL-reserved characters. Rotate to [A-Za-z0-9._~-]+ in .env.aws before AWS deployment."
}

Write-Host "[1/7] Dumping PostgreSQL chatwoot_production (online custom format)..."
Invoke-DockerBinaryToFile `
  -Arguments @("exec", "amir-local-postgres", "pg_dump", "-U", $PgUser, "-Fc", "-d", "chatwoot_production") `
  -OutputPath (Join-Path $BackupDir "chatwoot_production.dump")

Write-Host "[2/7] Dumping PostgreSQL n8n_db (online custom format, includes workflows, credentials & amir_runtime.waha_message_dedup)..."
Invoke-DockerBinaryToFile `
  -Arguments @("exec", "amir-local-postgres", "pg_dump", "-U", $PgUser, "-Fc", "-d", "n8n_db") `
  -OutputPath (Join-Path $BackupDir "n8n_db.dump")

Write-Host "[3/7] Dumping PostgreSQL globals/roles..."
Invoke-DockerBinaryToFile `
  -Arguments @("exec", "amir-local-postgres", "pg_dumpall", "-U", $PgUser, "--globals-only") `
  -OutputPath (Join-Path $BackupDir "pg_globals.sql")

Write-Host "[4/7] Creating atomic portable Redis RDB snapshot (protected env, zero CLI secret) & archiving n8n/Chatwoot..."
Invoke-DockerBinaryToFile `
  -Arguments @("exec", "-e", "REDISCLI_AUTH", "amir-local-redis", "redis-cli", "--rdb", "-") `
  -OutputPath (Join-Path $BackupDir "redis_dump.rdb") `
  -ExtraEnv @{ "REDISCLI_AUTH" = $RedisPass }

docker run --rm -v local-stack_amir_n8n_data:/data:ro -v "${BackupDir}:/backup" alpine:3.20 tar czf /backup/n8n_data.tar.gz -C /data .
if ($LASTEXITCODE -ne 0) { throw "n8n volume tar failed" }

docker run --rm -v local-stack_amir_chatwoot_storage:/data:ro -v "${BackupDir}:/backup" alpine:3.20 tar czf /backup/chatwoot_storage.tar.gz -C /data .
if ($LASTEXITCODE -ne 0) { throw "Chatwoot storage tar failed" }

Write-Host "[5/7] Archiving WAHA GOWS session volume..."
if ($PauseWahaForConsistency) {
  Write-Host "      Stopping ONLY local 'waha' service briefly for SQLite session consistency..." -ForegroundColor Yellow
  & docker compose -f $LocalComposeFile --env-file $EnvFile stop waha | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Failed to stop local 'waha' service cleanly." }
  try {
    docker run --rm -v local-stack_amir_waha_sessions:/data:ro -v "${BackupDir}:/backup" alpine:3.20 tar czf /backup/waha_sessions.tar.gz -C /data .
    if ($LASTEXITCODE -ne 0) { throw "WAHA session tar failed" }
  } finally {
    Write-Host "      Restarting ONLY local 'waha' service..." -ForegroundColor Yellow
    & docker compose -f $LocalComposeFile --env-file $EnvFile start waha | Out-Null
    if ($LASTEXITCODE -ne 0) {
      Write-Warning "Failed to restart local 'waha' service! Check docker ps / docker logs amir-waha-core immediately."
    }
  }

  # Verify local WAHA recovery (/ping + default session status = WORKING)
  Write-Host "      Verifying local WAHA recovery..."
  $wahaRecovered = $false
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $ping = Invoke-WebRequest -Uri "http://127.0.0.1:3008/ping" -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
      if ($ping.StatusCode -eq 200) {
        if ($WahaApiKey) {
          $sess = Invoke-RestMethod -Uri "http://127.0.0.1:3008/api/sessions/default" -Headers @{ "X-Api-Key" = $WahaApiKey } -TimeoutSec 5 -ErrorAction Stop
          if ($sess.status -eq "WORKING") {
            $wahaRecovered = $true
            break
          }
        } else {
          $wahaRecovered = $true
          break
        }
      }
    } catch {
      Start-Sleep -Seconds 2
    }
  }
  if (-not $wahaRecovered) {
    throw "Local WAHA service did not recover to WORKING status within 60s after restart! Inspect amir-waha-core logs."
  }
  Write-Host "      Verified local WAHA recovered to WORKING status." -ForegroundColor Green
} else {
  Write-Host "      Online read-only archive mode (local WAHA untouched; pass -PauseWahaForConsistency only for final migration backup)." -ForegroundColor Yellow
  docker run --rm -v local-stack_amir_waha_sessions:/data:ro -v "${BackupDir}:/backup" alpine:3.20 tar czf /backup/waha_sessions.tar.gz -C /data .
  if ($LASTEXITCODE -ne 0) { throw "WAHA session tar failed" }
}

Write-Host "[6/7] Verifying pg_restore headers, WAHA dedup schema presence, redis-check-rdb, and tar archives..."
foreach ($dump in @("chatwoot_production.dump", "n8n_db.dump")) {
  $len = (Get-Item -LiteralPath (Join-Path $BackupDir $dump)).Length
  if ($len -lt 10240) { throw "$dump is suspiciously small ($len bytes)" }
}

docker run --rm -v "${BackupDir}:/backup:ro" pgvector/pgvector:pg16 sh -c "pg_restore --list /backup/chatwoot_production.dump | head -n 5" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "chatwoot_production.dump verification failed" }

$n8nList = docker run --rm -v "${BackupDir}:/backup:ro" pgvector/pgvector:pg16 pg_restore --list /backup/n8n_db.dump
if ($LASTEXITCODE -ne 0) { throw "n8n_db.dump verification failed" }
if (-not ($n8nList -match 'waha_message_dedup')) {
  Write-Warning "n8n_db.dump does not contain amir_runtime.waha_message_dedup — 03-ec2-restore.sh will ensure the table exists."
}

docker run --rm -v "${BackupDir}:/backup:ro" redis:7.2-alpine redis-check-rdb /backup/redis_dump.rdb
if ($LASTEXITCODE -ne 0) { throw "redis-check-rdb integrity verification failed for redis_dump.rdb" }

foreach ($tgz in @("n8n_data.tar.gz", "chatwoot_storage.tar.gz", "waha_sessions.tar.gz")) {
  tar -tzf (Join-Path $BackupDir $tgz) | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Archive verification failed for $tgz" }
}

Write-Host "[7/7] Generating SHA-256 checksums & saving ACL-protected .env.docker.backup..."
$HashLines = Get-ChildItem -File -LiteralPath $BackupDir | Sort-Object Name | ForEach-Object {
  $h = (Get-FileHash -Algorithm SHA256 -Path $_.FullName).Hash.ToLowerInvariant()
  "$h  $($_.Name)"
}
$HashLines | Out-File -Encoding ascii (Join-Path $BackupDir "SHA256SUMS.txt")

# Save a private copy of .env.docker with restrictive Windows ACLs (current user only; never commit or upload to EC2)
$EnvBackupPath = Join-Path $BackupDir ".env.docker.backup"
Copy-Item -LiteralPath $EnvFile -Destination $EnvBackupPath
Protect-SecretFileAcl -FilePath $EnvBackupPath

Write-Host ""
Write-Host "=== BACKUP COMPLETED & VERIFIED ===" -ForegroundColor Green
Get-ChildItem -File -LiteralPath $BackupDir | Format-Table Name, Length, LastWriteTime -AutoSize
Write-Host "IMPORTANT: .env.docker.backup is ACL-restricted to your Windows user only. Do NOT upload it to Git or EC2." -ForegroundColor Yellow
