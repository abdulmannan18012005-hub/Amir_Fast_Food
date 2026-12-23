# Amir Fast Food — Oracle Cloud Always Free (ARM64) Production Runbook
# Zero Paid Services | Direct Reserved Public IPv4 HTTPS

> **Zero-Secret Policy:** Never place passwords, tokens, SSH private keys, or API keys in Git or documentation. Keep secrets strictly inside `/opt/amir-fast-food/infra/oracle-prod/.env.oracle` (`chmod 600`).

## 1. Architecture Overview

- **Frontend (Vercel — unchanged):** `https://amir-fast-food.vercel.app/`
- **Backend API (Railway — unchanged):** `https://amirfastfood-production.up.railway.app/`
- **Main Restaurant Database (Supabase PostgreSQL — unchanged):** Orders, menu, payments, refunds, outbox (`integration_events`) — **remains 100% separate in Supabase**.
- **Oracle Cloud Always Free VPS (Ubuntu 24.04 LTS, ARM64 `VM.Standard.A1.Flex`, 2 OCPUs, 8 GB RAM, 100 GB Boot Volume, 4 GB Swap, Reserved Public IPv4):**
  - `amir-prod-caddy` (`caddy:2.10.0-alpine`, `128m`) — ONLY public ports (`TCP 80` for Let's Encrypt HTTP-01 + redirect, `TCP 443` for HTTPS), serving a **Let's Encrypt short-lived IP-address certificate** managed by `acme.sh` and proxying **ONLY** `chatwoot-web:3000`.
  - `amir-prod-chatwoot-web` & `amir-prod-chatwoot-worker` (`amir-chatwoot:v3.16.0-arm64`, built natively on ARM64 from exact `v3.16.0` tag; `1g` + `896m`; `FORCE_SSL=false` inside Rails so internal n8n HTTP API calls work cleanly while Caddy enforces external HTTPS + HSTS).
  - `amir-prod-postgres` (`pgvector/pgvector:pg16`, `1g`) — PRIVATE internal DB hosting `chatwoot_production` & `n8n_db`.
  - `amir-prod-redis` (`redis:7.2-alpine`, `256m`) — PRIVATE Redis with AOF + RDB persistence (`appendonly yes`, `noeviction`).
  - `amir-prod-n8n` (`n8nio/n8n:2.50.9`, `768m`, supported stable 2.x release) — PRIVATE `127.0.0.1:5678`, SSH tunnel only.
  - `amir-prod-n8n-runners` (`n8nio/runners:2.50.9`, `256m`) — isolated external JS task runner executing Code nodes with a strict 4-variable `allowed-env` whitelist (ZERO Postgres/Redis/encryption-key access).
  - `amir-prod-waha-core` (`devlikeapro/waha:gows-arm-2026.11.1`, `1g`) — PRIVATE `127.0.0.1:3008`, SSH tunnel only.

## 2. Accessing Private Dashboards Safely (n8n & WAHA)

Neither n8n nor WAHA is exposed to the public internet. From your Windows laptop PowerShell, open an encrypted SSH tunnel **only when administering** (production runs 24/7 on Oracle even when your laptop is powered off):

```powershell
ssh -i "$HOME\.ssh\amir-oracle.key" -L 5678:127.0.0.1:5678 -L 3008:127.0.0.1:3008 ubuntu@<ORACLE_PUBLIC_IP>
```

While that SSH session is open:
- **n8n UI:** `http://127.0.0.1:5678`
- **WAHA Dashboard:** `http://127.0.0.1:3008/dashboard`
- **Chatwoot Support Inbox (public HTTPS directly on Reserved IP, no SSH needed):** `https://<ORACLE_PUBLIC_IP>`

## 3. Direct IP-Address HTTPS Post-Provisioning Verification Commands

Let's Encrypt IP-address certificates use the mandatory **`shortlived` profile (~6 days / 160 hours)**. Run these exact commands on the Oracle VPS once provisioned:

```bash
# 1. Initial issuance (before Caddy starts on port 80)
/opt/amir-fast-food/infra/oracle-prod/scripts/02b-vps-issue-ip-cert.sh

# 2. Start stack & verify HTTPS + HTTP->HTTPS redirect
cd /opt/amir-fast-food/infra/oracle-prod
docker compose -f docker-compose.oracle.yml --env-file .env.oracle up -d
curl -sI "http://<ORACLE_PUBLIC_IP>/" | grep -i '^location:'
curl -fsS "https://<ORACLE_PUBLIC_IP>/api"

# 3. Verify forced renewal & validated Caddy hot-reload (wait until Caddy is healthy)
/opt/amir-certs/acme/acme.sh --renew --home /opt/amir-certs/acme --config-home /opt/amir-certs/config -d "<ORACLE_PUBLIC_IP>" --force
docker logs --tail 20 amir-prod-caddy

# 4. Run certificate expiry & Let's Encrypt issuer monitor (<48h threshold)
/opt/amir-fast-food/infra/oracle-prod/scripts/07-cert-monitor.sh 48
```

## 4. n8n Upgrade (1.72.1 → 2.50.9 + External Task Runner) & Safe Rollback Plan

- On first VPS boot, `n8nio/n8n:2.50.9` runs forward-only TypeORM migrations on `n8n_db` while preserving all 3 workflows, their `active=true` states, execution history, and `N8N_ENCRYPTION_KEY`-encrypted credentials/users.
- Verify after boot:
  1. `docker logs --tail 100 amir-prod-n8n` and `docker logs --tail 50 amir-prod-n8n-runners` (confirm broker connected on port 5679, zero decryption/migration errors).
  2. Open n8n UI via SSH tunnel (`http://127.0.0.1:5678`), verify all 3 workflows are active, and confirm Workflow 1 Code node reads its 4 whitelisted `$env` values cleanly.
- Rollback (if ever needed): Stop the VPS stack (`docker compose -f docker-compose.oracle.yml --env-file .env.oracle stop`) and restore the untouched pre-upgrade `n8n_db.dump` or resume your untouched local laptop stack.

## 5. Health Checks & Oracle Idle-Reclamation Monitoring

```bash
/opt/amir-fast-food/infra/oracle-prod/scripts/04-vps-healthcheck.sh
sar -r   # Memory % history (Oracle Always Free idle threshold: <20% CPU, Net, AND Mem for 7 continuous days)
sar -u   # CPU % history
```

## 6. Consistent Backups (Atomic Redis RDB + AES-256-GCM) & Isolated Restore Testing

- **Daily VPS backup (03:30 PKT):** `./scripts/05-vps-daily-backup.sh` creates consistent `pg_dump`, `pg_globals.sql`, atomic `redis-cli --rdb` snapshot (verified with `redis-check-rdb`), all Docker volumes, Caddy config & IP certs, verifies integrity BEFORE pruning 7-day retention, and builds an **AES-256-GCM authenticated encrypted bundle** (`amir-backup-<STAMP>.tar.gz.gcm`).
- **Non-destructive isolated Redis restore test (never touches live Redis!):**
  ```bash
  ./scripts/08-test-redis-restore-isolated.sh /opt/amir-backups/daily/<STAMP>/redis_dump.rdb
  ```
- **Pull encrypted copy to your Windows laptop ($0, weekly or daily):**
  ```powershell
  .\infra\oracle-prod\scripts\06-pull-encrypted-backup-windows.ps1 -OracleIp "<ORACLE_PUBLIC_IP>"
  ```
- **Full-VM Loss Recovery:**
  1. Provision a new Ubuntu 24.04 ARM64 VM and run `01-vps-bootstrap.sh` + `build-chatwoot-arm64.sh`.
  2. Decrypt your latest `.tar.gz.gcm` on Windows using `backup-crypto.mjs`:
     ```powershell
     $env:BACKUP_ENCRYPTION_PASSPHRASE = "<YOUR_SAVED_PASSPHRASE>"
     node ".\infra\oracle-prod\scripts\backup-crypto.mjs" decrypt "D:\AmirFastFood_Backups\oracle-encrypted\amir-backup-<STAMP>.tar.gz.gcm" "D:\AmirFastFood_Backups\restore.tar.gz"
     Remove-Item Env:BACKUP_ENCRYPTION_PASSPHRASE
     ```
  3. Extract `restore.tar.gz`, SCP the timestamped backup folder and `.env.oracle` (`chmod 600`) to the new VPS, update `ORACLE_PUBLIC_IP` if IP changed, run `./scripts/03-vps-restore.sh` → `./scripts/02b-vps-issue-ip-cert.sh` → `docker compose up -d`.
  4. Update Railway `CHATWOOT_API_BASE_URL` if the IP changed.

## 7. WAHA Session Recovery (If WhatsApp Ever Logs Out)

1. Open SSH tunnel: `ssh -i "$HOME\.ssh\amir-oracle.key" -L 3008:127.0.0.1:3008 ubuntu@<ORACLE_PUBLIC_IP>`
2. Open `http://127.0.0.1:3008/dashboard`, log in with `WAHA_DASHBOARD_USERNAME` / `WAHA_DASHBOARD_PASSWORD`.
3. Restart the `default` session and scan the QR code from WhatsApp Linked Devices.
4. Confirm webhook remains `http://n8n:5678/webhook/waha-incoming` (`message,session.status`).
