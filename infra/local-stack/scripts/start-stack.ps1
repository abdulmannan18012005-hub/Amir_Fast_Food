$ErrorActionPreference = "Stop"
$stackDir = Split-Path -Parent $PSScriptRoot
Set-Location $stackDir

if (-not (Test-Path ".env.docker")) {
  Write-Error "Missing infra/local-stack/.env.docker. Copy .env.docker.example to .env.docker and fill secrets first."
  exit 1
}

Write-Host "Ensuring Chatwoot database schema is prepared..." -ForegroundColor Cyan
docker compose --env-file .env.docker up -d postgres redis
Start-Sleep -Seconds 5
docker compose --env-file .env.docker --profile init run --rm chatwoot-prepare

Write-Host "Starting Chatwoot, n8n, and WAHA Core..." -ForegroundColor Green
docker compose --env-file .env.docker up -d chatwoot-web chatwoot-worker n8n waha

Write-Host "`nLocal stack ready (all bound to 127.0.0.1):" -ForegroundColor Green
Write-Host "  Chatwoot CE : http://127.0.0.1:3005"
Write-Host "  n8n CE      : http://127.0.0.1:5678"
Write-Host "  WAHA Core   : http://127.0.0.1:3008"
