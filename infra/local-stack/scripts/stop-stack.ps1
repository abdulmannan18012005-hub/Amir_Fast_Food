$ErrorActionPreference = "Stop"
$stackDir = Split-Path -Parent $PSScriptRoot
Set-Location $stackDir

Write-Host "Stopping Amir Fast Food local Docker stack (data volumes preserved)..." -ForegroundColor Yellow
docker compose --env-file .env.docker down
