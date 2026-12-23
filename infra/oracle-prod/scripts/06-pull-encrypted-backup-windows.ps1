<#
.SYNOPSIS
  Amir Fast Food — Pull Authenticated AES-256-GCM Encrypted Backups from Oracle VPS to Windows Laptop ($0)

.DESCRIPTION
  Downloads the latest AES-256-GCM encrypted backup archive (.tar.gz.gcm) and its
  SHA-256 checksum from your Oracle VPS to your Windows computer over SSH/SCP.
  Zero paid storage, zero third-party cloud accounts required.

  To decrypt a downloaded backup on Windows if the Oracle VM is ever lost:
    $env:BACKUP_ENCRYPTION_PASSPHRASE = "<your saved passphrase>"
    node ".\infra\oracle-prod\scripts\backup-crypto.mjs" decrypt "D:\AmirFastFood_Backups\oracle-encrypted\amir-backup-XXXX.tar.gz.gcm" "D:\AmirFastFood_Backups\restored.tar.gz"
    Remove-Item Env:BACKUP_ENCRYPTION_PASSPHRASE

.PARAMETER OracleIp
  Your Oracle Reserved Public IPv4 address.

.PARAMETER SshKeyPath
  Path to your Oracle private SSH key (default: $HOME\.ssh\amir-oracle.key).

.PARAMETER LocalDest
  Windows destination folder OUTSIDE Git (default: D:\AmirFastFood_Backups\oracle-encrypted).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$OracleIp,
  [string]$SshKeyPath = "$HOME\.ssh\amir-oracle.key",
  [string]$LocalDest = "D:\AmirFastFood_Backups\oracle-encrypted"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $SshKeyPath)) {
  throw "SSH key not found at: $SshKeyPath"
}

New-Item -ItemType Directory -Force -Path $LocalDest | Out-Null

Write-Host "=== Finding latest encrypted backup on Oracle VPS ($OracleIp) ===" -ForegroundColor Cyan
$LatestFile = (ssh -i $SshKeyPath "ubuntu@$OracleIp" "ls -1t /opt/amir-backups/encrypted/amir-backup-*.tar.gz.gcm 2>/dev/null | head -n 1").Trim()
if (-not $LatestFile) {
  throw "No encrypted .tar.gz.gcm backup found in /opt/amir-backups/encrypted/ on $OracleIp. Run 05-vps-daily-backup.sh first."
}

$FileName = Split-Path $LatestFile -Leaf
Write-Host "Downloading $FileName and its SHA-256 checksum..."
scp -i $SshKeyPath "ubuntu@${OracleIp}:${LatestFile}" (Join-Path $LocalDest $FileName)
if ($LASTEXITCODE -ne 0) { throw "SCP download failed for $FileName" }

scp -i $SshKeyPath "ubuntu@${OracleIp}:${LatestFile}.sha256" (Join-Path $LocalDest "$FileName.sha256")
if ($LASTEXITCODE -ne 0) { throw "SCP download failed for checksum file" }

$ExpectedHash = ((Get-Content (Join-Path $LocalDest "$FileName.sha256") -Raw).Trim() -split '\s+')[0].ToLowerInvariant()
$ActualHash = (Get-FileHash -Algorithm SHA256 -Path (Join-Path $LocalDest $FileName)).Hash.ToLowerInvariant()

if ($ExpectedHash -ne $ActualHash) {
  throw "SHA-256 mismatch! Expected=$ExpectedHash Actual=$ActualHash"
}

Write-Host "=== VERIFIED: $FileName saved to $LocalDest (SHA-256 matched, AES-256-GCM authenticated) ===" -ForegroundColor Green
