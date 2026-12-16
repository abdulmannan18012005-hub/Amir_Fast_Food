<#
.SYNOPSIS
  Amir Fast Food — Pull & Strictly Validate `age`-Encrypted Backups from AWS EC2 (Section 6)

.DESCRIPTION
  Downloads the latest `age`-encrypted backup archive (.tar.gz.age) and its SHA-256 checksum
  from your AWS EC2 instance over SSH/SCP into temporary `.partial` files, validates:
    - SSH and SCP exit codes,
    - Exact `.sha256` format (`64-hex  filename`) and exact archive filename match,
    - Non-empty archive with valid `age-encryption.org/v1` header,
    - SHA-256 checksum match,
  and only then renames the verified files to their final filenames (deleting `.partial` files on any error).

  To decrypt a downloaded backup offline on Windows:
    age -d -i "$HOME\.age\amir-fast-food-aws-backup-x25519.key" -o "D:\AmirFastFood_Backups\restored.tar.gz" "D:\AmirFastFood_Backups\aws-encrypted\amir-backup-XXXX.tar.gz.age"

.PARAMETER AwsIp
  Your AWS EC2 Elastic Public IPv4 address (e.g., 32.236.218.23).

.PARAMETER SshUser
  SSH username on EC2 (default: ubuntu).

.PARAMETER SshKeyPath
  Path to your AWS EC2 private SSH key (.pem) (default: D:\Downloads\amir-fast-food-key.pem).

.PARAMETER LocalDest
  Windows destination folder OUTSIDE Git (default: D:\AmirFastFood_Backups\aws-encrypted).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$AwsIp,
  [string]$SshUser = "ubuntu",
  [string]$SshKeyPath = "D:\Downloads\amir-fast-food-key.pem",
  [string]$LocalDest = "D:\AmirFastFood_Backups\aws-encrypted"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $SshKeyPath)) {
  throw "SSH key not found at: $SshKeyPath (pass -SshKeyPath with your actual .pem path)."
}

New-Item -ItemType Directory -Force -Path $LocalDest | Out-Null

Write-Host "=== Finding latest verified age-encrypted backup on AWS EC2 (${SshUser}@${AwsIp}) ===" -ForegroundColor Cyan
$LatestOutput = & ssh -o BatchMode=yes -o ConnectTimeout=15 -i $SshKeyPath "${SshUser}@${AwsIp}" "ls -1t /opt/amir-backups/encrypted/amir-backup-*.tar.gz.age 2>/dev/null | head -n 1"
if ($LASTEXITCODE -ne 0) {
  throw "SSH query to ${SshUser}@${AwsIp} failed (exit=$LASTEXITCODE)."
}

$LatestFile = ($LatestOutput | Out-String).Trim()
if (-not $LatestFile) {
  throw "No finalized .tar.gz.age backup found in /opt/amir-backups/encrypted/ on $AwsIp. Run 05-ec2-daily-backup.sh first."
}

$FileName = Split-Path -Path $LatestFile -Leaf
if ($FileName -notmatch '^amir-backup-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}\.tar\.gz\.age$') {
  throw "Unexpected backup filename returned by remote server: '$FileName'. Aborting for safety."
}

$FinalArchive = Join-Path $LocalDest $FileName
$FinalSha     = Join-Path $LocalDest "$FileName.sha256"
$TempArchive  = "$FinalArchive.partial"
$TempSha      = "$FinalSha.partial"

Remove-Item -LiteralPath $TempArchive, $TempSha -Force -ErrorAction SilentlyContinue

try {
  Write-Host "Downloading $FileName and $FileName.sha256 into temporary .partial files..."
  & scp -o BatchMode=yes -o ConnectTimeout=15 -i $SshKeyPath "${SshUser}@${AwsIp}:${LatestFile}" $TempArchive
  if ($LASTEXITCODE -ne 0) { throw "SCP download failed for $FileName (exit=$LASTEXITCODE)." }

  & scp -o BatchMode=yes -o ConnectTimeout=15 -i $SshKeyPath "${SshUser}@${AwsIp}:${LatestFile}.sha256" $TempSha
  if ($LASTEXITCODE -ne 0) { throw "SCP download failed for $FileName.sha256 (exit=$LASTEXITCODE)." }

  if (-not (Test-Path -LiteralPath $TempArchive) -or (Get-Item -LiteralPath $TempArchive).Length -lt 64) {
    throw "Downloaded archive $TempArchive is missing or unexpectedly empty/truncated."
  }

  # Validate checksum file format strictly: "<64-hex>  <exact-filename>"
  $ShaLines = @(Get-Content -LiteralPath $TempSha | Where-Object { $_.Trim().Length -gt 0 })
  if ($ShaLines.Count -ne 1) {
    throw "Invalid checksum file format in $FileName.sha256 (expected 1 line, found $($ShaLines.Count))."
  }
  if ($ShaLines[0].Trim() -notmatch '^([0-9a-fA-F]{64})\s+\*?(\S+)$') {
    throw "Malformed SHA-256 checksum line in $FileName.sha256."
  }
  $ExpectedHash = $Matches[1].ToLowerInvariant()
  $ChecksumFileName = $Matches[2]
  if ($ChecksumFileName -ne $FileName) {
    throw "Checksum filename mismatch! Expected '$FileName' but .sha256 references '$ChecksumFileName'."
  }

  # Validate age header on downloaded archive
  $FirstLine = (Get-Content -LiteralPath $TempArchive -TotalCount 1 -Encoding Ascii)
  if ($FirstLine -ne "age-encryption.org/v1") {
    throw "Downloaded archive failed age header check (expected 'age-encryption.org/v1')."
  }

  # Validate SHA-256 integrity
  $ActualHash = (Get-FileHash -Algorithm SHA256 -Path $TempArchive).Hash.ToLowerInvariant()
  if ($ExpectedHash -ne $ActualHash) {
    throw "SHA-256 mismatch! Expected=$ExpectedHash Actual=$ActualHash"
  }

  # Atomically promote verified downloads to final paths
  Move-Item -LiteralPath $TempArchive -Destination $FinalArchive -Force
  Move-Item -LiteralPath $TempSha -Destination $FinalSha -Force

  Write-Host "=== VERIFIED: $FileName saved to $LocalDest (age header & SHA-256 verified) ===" -ForegroundColor Green
} catch {
  Remove-Item -LiteralPath $TempArchive, $TempSha -Force -ErrorAction SilentlyContinue
  throw
}
