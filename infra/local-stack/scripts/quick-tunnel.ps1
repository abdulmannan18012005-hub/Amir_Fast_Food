$ErrorActionPreference = "Stop"
$stackDir = Split-Path -Parent $PSScriptRoot
Set-Location $stackDir

Write-Host "Starting ephemeral Cloudflare Quick Tunnel to local Chatwoot (http://127.0.0.1:3005)..." -ForegroundColor Cyan
Write-Host "Note: Quick Tunnel URL changes on restart. Update FRONTEND_URL / CHATWOOT_BASE_URL if you use this URL in Vercel/Railway." -ForegroundColor Yellow
cloudflared tunnel --url http://127.0.0.1:3005
