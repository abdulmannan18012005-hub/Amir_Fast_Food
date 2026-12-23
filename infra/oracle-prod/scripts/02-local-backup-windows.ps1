<#
.SYNOPSIS
  Amir Fast Food — Local Windows Docker Stack Backup Script (Consistent, Verified)

.DESCRIPTION
  Creates a verified local backup OUTSIDE the Git repository before migrating to Oracle Cloud.
  Backs up:
    - PostgreSQL logical dumps (chatwoot_production.dump, n8n_db.dump, pg_globals.sql)
    - Portable consistent Redis snapshot via `redis-cli --rdb` (zero service interruption,
      zero partial MP-AOF risk) verified with `redis-check-rdb`
    - n8n data volume archive
    - Chatwoot storage volume archive
    - WAHA GOWS WhatsApp session volume archive (optionally pauses amir-waha-core for ~5-10s for SQLite consistency)
    - Copies infra/local-stack/.env.docker into the private backup folder
    - Verifies dump sizes, pg_restore --list, redis-check-rdb, tar archives, and generates SHA256SUMS.txt

.PARAMETER BackupRoot
  Destination parent directory OUTSIDE Git (default: D:\AmirFastFood_Backups)

.PARAMETER PauseWahaForConsistency
  Switch: briefly stops amir-waha-core (~5-10s) during WAHA volume tar archive, then starts it again.
  Recommended right before final Oracle VPS migration.
#>
[CmdletBinding()]
param(
  [string]$BackupRoot = "D:\AmirFastFood_Backups",
  [switch]$PauseWahaForConsistency
)

$ErrorActionPreference = "Stop"

$ProjectRoot = "D:\5th Semester\Web Technologies\AMR Fast Food"
$LocalStackDir = Join-Path $ProjectRoot "infra\local-stack"
$EnvFile = Join-Path $LocalStackDir ".env.docker"

if (-not (Test-Path $EnvFile)) {
  throw "Missing local environment file: $EnvFile"
}

docker info *> $null
if ($LASTEXITCODE -ne 0) {
  throw "Docker Desktop is not running. Start Docker Desktop and wait for containers to be healthy, then re-run."
}

$Timestamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$BackupDir = Join-Path $BackupRoot $Timestamp
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

Write-Host "=== Backup destination: $BackupDir ===" -ForegroundColor Cyan

# Read LOCAL_PG_USER and REDIS_PASSWORD without printing secrets
$PgUser = "amir_local"
$RedisPass = ""
foreach ($line in Get-Content $EnvFile) {
  if ($line -match '^LOCAL_PG_USER=(.+)$') { $PgUser = $Matches[1].Trim() }
  if ($line -match '^REDIS_PASSWORD=(.+)$') { $RedisPass = $Matches[1].Trim() }
}

Write-Host "[1/7] Dumping PostgreSQL chatwoot_production (online custom format)..."
cmd /c "docker exec amir-local-postgres pg_dump -U $PgUser -Fc -d chatwoot_production > `"$BackupDir\chatwoot_production.dump`""
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed for chatwoot_production" }

Write-Host "[2/7] Dumping PostgreSQL n8n_db (online custom format)..."
cmd /c "docker exec amir-local-postgres pg_dump -U $PgUser -Fc -d n8n_db > `"$BackupDir\n8n_db.dump`""
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed for n8n_db" }

Write-Host "[3/7] Dumping PostgreSQL globals/roles..."
cmd /c "docker exec amir-local-postgres pg_dumpall -U $PgUser --globals-only > `"$BackupDir\pg_globals.sql`""
if ($LASTEXITCODE -ne 0) { throw "pg_dumpall failed" }

Write-Host "[4/7] Creating atomic portable Redis RDB snapshot (redis-cli --rdb, zero interruption) & archiving n8n/Chatwoot..."
if (-not $RedisPass) { throw "REDIS_PASSWORD not found in $EnvFile" }
cmd /c "docker exec -e REDISCLI_AUTH=$RedisPass amir-local-redis redis-cli --rdb - > `"$BackupDir\redis_dump.rdb`""
if ($LASTEXITCODE -ne 0) { throw "redis-cli --rdb snapshot failed" }

docker run --rm -v local-stack_amir_n8n_data:/data:ro -v "${BackupDir}:/backup" alpine:3.20 tar czf /backup/n8n_data.tar.gz -C /data .
if ($LASTEXITCODE -ne 0) { throw "n8n volume tar failed" }

docker run --rm -v local-stack_amir_chatwoot_storage:/data:ro -v "${BackupDir}:/backup" alpine:3.20 tar czf /backup/chatwoot_storage.tar.gz -C /data .
if ($LASTEXITCODE -ne 0) { throw "Chatwoot storage tar failed" }

Write-Host "[5/7] Archiving WAHA GOWS session volume..."
if ($PauseWahaForConsistency) {
  Write-Host "      Pausing amir-waha-core briefly for SQLite session consistency..." -ForegroundColor Yellow
  docker stop amir-waha-core | Out-Null
  try {
    docker run --rm -v local-stack_amir_waha_sessions:/data:ro -v "${BackupDir}:/backup" alpine:3.20 tar czf /backup/waha_sessions.tar.gz -C /data .
    if ($LASTEXITCODE -ne 0) { throw "WAHA session tar failed" }
  } finally {
    docker start amir-waha-core | Out-Null
    Write-Host "      Restarted amir-waha-core." -ForegroundColor Green
  }
} else {
  Write-Host "      Online archive mode (pass -PauseWahaForConsistency right before final VPS cutover)." -ForegroundColor Yellow
  docker run --rm -v local-stack_amir_waha_sessions:/data:ro -v "${BackupDir}:/backup" alpine:3.20 tar czf /backup/waha_sessions.tar.gz -C /data .
  if ($LASTEXITCODE -ne 0) { throw "WAHA session tar failed" }
}

Write-Host "[6/7] Verifying pg_restore headers, redis-check-rdb integrity, and tar archives..."
foreach ($dump in @("chatwoot_production.dump", "n8n_db.dump")) {
  $len = (Get-Item (Join-Path $BackupDir $dump)).Length
  if ($len -lt 10240) { throw "$dump is suspiciously small ($len bytes)" }
}

docker run --rm -v "${BackupDir}:/backup:ro" pgvector/pgvector:pg16 sh -c "pg_restore --list /backup/chatwoot_production.dump | head -n 5" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "chatwoot_production.dump verification failed" }

docker run --rm -v "${BackupDir}:/backup:ro" pgvector/pgvector:pg16 sh -c "pg_restore --list /backup/n8n_db.dump | head -n 5" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "n8n_db.dump verification failed" }

docker run --rm -v "${BackupDir}:/backup:ro" redis:7.2-alpine redis-check-rdb /backup/redis_dump.rdb
if ($LASTEXITCODE -ne 0) { throw "redis-check-rdb integrity verification failed for redis_dump.rdb" }

foreach ($tgz in @("n8n_data.tar.gz", "chatwoot_storage.tar.gz", "waha_sessions.tar.gz")) {
  tar -tzf (Join-Path $BackupDir $tgz) | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Archive verification failed for $tgz" }
}

Write-Host "[7/7] Generating SHA-256 checksums..."
$HashLines = Get-ChildItem -File $BackupDir | Sort-Object Name | ForEach-Object {
  $h = (Get-FileHash -Algorithm SHA256 -Path $_.FullName).Hash.ToLowerInvariant()
  "$h  $($_.Name)"
}
$HashLines | Out-File -Encoding ascii (Join-Path $BackupDir "SHA256SUMS.txt")

# Save a private copy of .env.docker in the backup folder (never commit!)
Copy-Item $EnvFile (Join-Path $BackupDir ".env.docker.backup")

Write-Host ""
Write-Host "=== BACKUP COMPLETED & VERIFIED ===" -ForegroundColor Green
Get-ChildItem -File $BackupDir | Format-Table Name, Length, LastWriteTime -AutoSize
Write-Host "IMPORTANT: Keep $BackupDir private (contains .env.docker.backup). Never upload it to Git." -ForegroundColor Yellow
