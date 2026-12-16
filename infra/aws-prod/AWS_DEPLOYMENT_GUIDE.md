# Amir Fast Food — AWS EC2 Production Deployment Guide (x86-64, Hardened)

## Exact Environment Details
- **AWS EC2 Region / Shape:** `ap-southeast-2` (Sydney) · `m7i-flex.large` (`2 vCPU`, `8 GiB RAM`, `50 GiB gp3`, Ubuntu Server 24.04 LTS x86-64)
- **EC2 Elastic Public IPv4:** `32.236.218.23`
- **EC2 SSH Username:** `ubuntu`
- **Windows SSH Private Key:** `D:\Downloads\amir-fast-food-key.pem`
- **Windows Project Root:** `D:\5th Semester\Web Technologies\AMR Fast Food`
- **Local Docker Stack Directory:** `D:\5th Semester\Web Technologies\AMR Fast Food\infra\local-stack`
- **Local Compose File:** `D:\5th Semester\Web Technologies\AMR Fast Food\infra\local-stack\docker-compose.yml`
- **Local Environment File:** `D:\5th Semester\Web Technologies\AMR Fast Food\infra\local-stack\.env.docker`
- **Local Services:** `postgres`, `redis`, `waha`, `chatwoot-web`, `chatwoot-worker`, `n8n` (local WAHA container: `amir-waha-core`)
- **n8n Workflows Source Folder:** `D:\5th Semester\Web Technologies\AMR Fast Food\automation\n8n\workflows`

## Preserved Production Architecture (Unchanged)
| Component | Host | Status |
|---|---|---|
| Frontend | Vercel (`https://amir-fast-food.vercel.app/`) | Preserved unchanged |
| Backend API | Railway (`https://amirfastfood-production.up.railway.app/`) | Preserved (update ONLY `CHATWOOT_BASE_URL` in Step 15) |
| Application Database | Supabase PostgreSQL | Preserved 100% separate from EC2 PostgreSQL |
| Media / AI / Email / Push | Cloudinary, Gemini 3.1 Flash-Lite, Gmail REST OAuth2, Web Push VAPID | Preserved unchanged |

## Self-Hosted Docker Services on EC2 (`docker-compose.aws.yml`)
All images are official `linux/amd64` (x86-64) releases — no custom ARM64 Chatwoot build required:

| Service | Official x86-64 Image | Compose Profile | Memory Limit | Network / Port Exposure |
|---|---|---|---|---|
| `caddy` | `caddy:2.10.0-alpine` | default | `128 MiB` | Public TCP `80`, `443` ONLY (proxies ONLY Chatwoot) |
| `chatwoot-web` | `chatwoot/chatwoot:v3.16.0` | default | `1,024 MiB` | Private `127.0.0.1:3005` + Caddy `:443` |
| `chatwoot-worker` | `chatwoot/chatwoot:v3.16.0` | default | `896 MiB` | Private `amir_prod_internal` bridge only |
| `n8n` | `n8nio/n8n:2.50.9` | default | `768 MiB` | Private `127.0.0.1:5678` (SSH tunnel only) |
| `n8n-runners` | `n8nio/runners:2.50.9` | default | `256 MiB` | Private bridge only (zero DB/key/WAHA/outbox secrets) |
| `postgres` | `pgvector/pgvector:pg16` | default | `1,024 MiB` | Private bridge only (`chatwoot_production` & `n8n_db`) |
| `redis` | `redis:7.2-alpine` | default | `256 MiB` | Private bridge only |
| `waha` | `devlikeapro/waha:gows-2026.11.1` | **`whatsapp` (opt-in)** | `1,024 MiB` | Private `127.0.0.1:3008` (SSH tunnel only) |
| **Total `mem_limit` Ceiling** | — | — | **5,376 MiB (5.25 GiB)** | **~2.75 GiB RAM headroom + 4 GiB swap cushion** |

---

## Exact 16-Step Deployment Order

> **CRITICAL RULE:** Do not execute any step below until you have reviewed and approved this deployment package. Never run `docker compose down -v`.

### Step 1 — Prepare EC2 (AWS Security Group, File Transfer & Bootstrap)
1. **Verify AWS Security Group inbound rules allow ONLY 3 TCP ports:**
   - `TCP 22` — restricted to your IP CIDR
   - `TCP 80` — `0.0.0.0/0` (Let's Encrypt HTTP-01 & redirect to HTTPS)
   - `TCP 443` — `0.0.0.0/0` (HTTPS Chatwoot via Caddy)
2. **Generate your offline `age` backup keypair on Windows** (private key stays ONLY on Windows / password manager; NEVER copy it to EC2):
   ```powershell
   winget install FiloSottile.age
   New-Item -ItemType Directory -Force -Path "$HOME\.age" | Out-Null
   age-keygen -o "$HOME\.age\amir-backup-private.key"
   ```
   Copy **only** the public key (`age1...`) for Step 2.
3. **Upload ONLY `infra/aws-prod/` (excluding any real `.env` files) and `automation/n8n/workflows/` to EC2:**
   ```powershell
   ssh -i "D:\Downloads\amir-fast-food-key.pem" ubuntu@32.236.218.23 "sudo mkdir -p /opt/amir-fast-food/infra /opt/amir-fast-food/automation/n8n && sudo chown -R ubuntu:ubuntu /opt/amir-fast-food"

   scp -i "D:\Downloads\amir-fast-food-key.pem" -r "D:\5th Semester\Web Technologies\AMR Fast Food\infra\aws-prod" "ubuntu@32.236.218.23:/opt/amir-fast-food/infra/"
   scp -i "D:\Downloads\amir-fast-food-key.pem" -r "D:\5th Semester\Web Technologies\AMR Fast Food\automation\n8n\workflows" "ubuntu@32.236.218.23:/opt/amir-fast-food/automation/n8n/"
   ```
   *(Verify no real `.env` files were uploaded: `ssh -i "D:\Downloads\amir-fast-food-key.pem" ubuntu@32.236.218.23 "find /opt/amir-fast-food -name '.env*' ! -name '*.example'"` — must return empty.)*
4. **SSH into EC2 and run the idempotent bootstrap script:**
   ```bash
   ssh -i "D:\Downloads\amir-fast-food-key.pem" ubuntu@32.236.218.23
   chmod +x /opt/amir-fast-food/infra/aws-prod/scripts/*.sh
   sudo /opt/amir-fast-food/infra/aws-prod/scripts/01-ec2-bootstrap.sh
   ```
   If the script reports `REBOOT REQUIRED`, run `sudo reboot`, wait ~60s, and SSH back in as `ubuntu`. Otherwise log out (`exit`) and SSH back in so the `docker` group takes effect.

---

### Step 2 — Configure `/opt/amir-fast-food/infra/aws-prod/.env.aws` (`chmod 600`)
```bash
cd /opt/amir-fast-food/infra/aws-prod
cp .env.aws.example .env.aws
chmod 600 .env.aws
openssl rand -hex 32   # paste into N8N_RUNNERS_AUTH_TOKEN
nano .env.aws
```
Required values:
- `AWS_PUBLIC_IP=32.236.218.23`
- `ACME_EMAIL=<your real email>`
- `CERT_ALERT_WEBHOOK_URL=<optional external webhook URL; leave blank if configuring in Step 14>`
- `CERT_ALERT_USE_EC2_WAHA=false` *(MUST stay `false` until after Step 13!)*
- `BACKUP_AGE_RECIPIENT=age1...` *(public key ONLY — never paste `AGE-SECRET-KEY-1...`!)*
- `REDIS_PASSWORD` *(URL-safe characters `[A-Za-z0-9._~-]+` ONLY)*
- Copy exact values from local `infra/local-stack/.env.docker` for `LOCAL_PG_USER`, `LOCAL_PG_PASSWORD`, `REDIS_PASSWORD`, `CHATWOOT_SECRET_KEY_BASE`, `N8N_ENCRYPTION_KEY`, `WAHA_API_KEY`, `WAHA_DASHBOARD_PASSWORD`, `OUTBOX_SECRET`, `CHATWOOT_API_ACCESS_TOKEN`, `OWNER_WHATSAPP_JID`.

---

### Step 3 — Pre-Pull All Docker Images on EC2
```bash
cd /opt/amir-fast-food/infra/aws-prod
docker compose -f docker-compose.aws.yml --env-file .env.aws --profile whatsapp pull
```

---

### Step 4 — Issue & Verify Let's Encrypt ECDSA Short-Lived IP Certificate
Run strictly as user **`ubuntu`** (never `root`) so all cron jobs and `/opt/amir-certs/` files are owned by `ubuntu`:
```bash
cd /opt/amir-fast-food/infra/aws-prod
./scripts/02b-ec2-issue-ip-cert.sh
```
This issues an ECDSA (`ec-384`) `shortlived` IP cert for `32.236.218.23` using pinned `acme.sh` release `v3.1.8` natively in webroot mode (zero `sed` rewrites), verifies issuer (`Let's Encrypt`), exact `IP Address:32.236.218.23` SAN, validity period, `Caddyfile` validation, and installs 12-hour renewal & daily monitoring cron jobs under user `ubuntu`.

---

### Step 5 — Back Up Local Windows Services
On Windows PowerShell (from `D:\5th Semester\Web Technologies\AMR Fast Food`):
- **Dry-run / online backup** (does NOT stop local WAHA):
  ```powershell
  .\infra\aws-prod\scripts\02-local-backup-windows.ps1
  ```
- **Final migration backup** (briefly stops & restarts ONLY local `waha` for SQLite consistency, then verifies `default` returns `WORKING`):
  ```powershell
  .\infra\aws-prod\scripts\02-local-backup-windows.ps1 -PauseWahaForConsistency
  ```
  *(Note: `.env.docker.backup` is ACL-restricted to your Windows user only — do NOT upload `.env.docker.backup` to EC2.)*

---

### Step 6 — Upload & Verify Backup on EC2
On Windows PowerShell (replace `<TIMESTAMP>` with the folder created in Step 5):
```powershell
$Stamp = "<TIMESTAMP>"
$LocalDir = Join-Path "D:\AmirFastFood_Backups\aws-migration" $Stamp
ssh -i "D:\Downloads\amir-fast-food-key.pem" ubuntu@32.236.218.23 "mkdir -p /opt/amir-backups/$Stamp && chmod 700 /opt/amir-backups/$Stamp"
scp -i "D:\Downloads\amir-fast-food-key.pem" `
  "$LocalDir\chatwoot_production.dump" `
  "$LocalDir\n8n_db.dump" `
  "$LocalDir\pg_globals.sql" `
  "$LocalDir\redis_dump.rdb" `
  "$LocalDir\n8n_data.tar.gz" `
  "$LocalDir\chatwoot_storage.tar.gz" `
  "$LocalDir\waha_sessions.tar.gz" `
  "$LocalDir\SHA256SUMS.txt" `
  "ubuntu@32.236.218.23:/opt/amir-backups/$Stamp/"
```
Verify checksums on EC2:
```bash
cd /opt/amir-backups/<TIMESTAMP> && sha256sum -c SHA256SUMS.txt
```

---

### Step 7 — Run Staged Restore on EC2 (Does NOT Start WAHA)
```bash
cd /opt/amir-fast-food/infra/aws-prod
./scripts/03-ec2-restore.sh /opt/amir-backups/<TIMESTAMP>
```
Pre-validates all checksums/dumps/RDB/tarballs, stages Redis RDB → MP-AOF (full 11-step check) + volume extracts separately, snapshots any existing live volumes, stages PostgreSQL into `*_restore` DBs, validates extensions/tables/workflows/`amir_runtime.waha_message_dedup`, switches with state-inspected automatic rollback protection, and preserves previous DBs under unique timestamped names (`chatwoot_production_prev_<STAMP>`, `n8n_db_prev_<STAMP>`) plus pre-restore volume snapshots without ever deleting older recovery databases.

---

### Step 8 — Start AWS Core Services WITHOUT WAHA
```bash
cd /opt/amir-fast-food/infra/aws-prod
docker compose -f docker-compose.aws.yml --env-file .env.aws up -d
```
*(WAHA is excluded via `profiles: ["whatsapp"]` — only the 7 core services start.)*

---

### Step 9 — Verify Chatwoot HTTPS, n8n 2.50.9 & Renewal Config
Wait ~45–60 seconds for Chatwoot & n8n 2.50.9 migrations to finish, then run:
```bash
cd /opt/amir-fast-food/infra/aws-prod
./scripts/04-ec2-healthcheck.sh
./scripts/07-cert-monitor.sh 48
/opt/amir-certs/run-acme-renew.sh
```
Confirm:
- `https://32.236.218.23/api` returns `{"version":"3.16.0","queue_services":"ok","data_services":"ok"}` and `07-cert-monitor.sh` reports live `:443` fingerprint matches local cert.
- `amir-prod-chatwoot-worker` reports `healthy`.
- `amir-prod-n8n` (`2.50.9`) and `amir-prod-n8n-runners` report `healthy`, with all 3 workflows active, `amirLocalPgDedup01` credential intact, and `amir_runtime.waha_message_dedup` present.
- Inspect private UIs via SSH tunnel if needed:
  ```powershell
  ssh -i "D:\Downloads\amir-fast-food-key.pem" -N -L 5678:127.0.0.1:5678 ubuntu@32.236.218.23
  ```

---

### Step 10 — Obtain Explicit Approval for WhatsApp Handoff
Confirm Step 9 passed completely before proceeding to Step 11. Never run local WAHA and AWS WAHA simultaneously.

---

### Step 11 — Stop ONLY Local Windows WAHA (Keep Other Local Services Intact!)
On Windows PowerShell:
```powershell
docker compose -f "D:\5th Semester\Web Technologies\AMR Fast Food\infra\local-stack\docker-compose.yml" --env-file "D:\5th Semester\Web Technologies\AMR Fast Food\infra\local-stack\.env.docker" stop waha
```
Verify `amir-waha-core` is stopped: `docker ps --filter "name=amir-waha-core"`.

---

### Step 12 — Start AWS WAHA with Interactive Confirmation
On AWS EC2:
```bash
cd /opt/amir-fast-food/infra/aws-prod
./scripts/03b-ec2-start-waha.sh
```
Type `LOCAL_WAHA_STOPPED` when prompted.

---

### Step 13 — Verify WhatsApp Session & Single-Reply Handling
- Confirm `03b-ec2-start-waha.sh` reports `{"name":"default","status":"WORKING","engine":"GOWS",...}`.
- Send a test WhatsApp message (`Hi`) from your secondary number and confirm **exactly 1** reply arrives (protected by `amir_runtime.waha_message_dedup`).
- Access WAHA Dashboard privately only via SSH tunnel if needed:
  ```powershell
  ssh -i "D:\Downloads\amir-fast-food-key.pem" -N -L 3008:127.0.0.1:3008 ubuntu@32.236.218.23
  ```

---

### Step 14 — Configure Encrypted Daily Backups & External Certificate Monitoring
1. **Verify backup cron ownership (`ubuntu`) & log permissions (`chmod 600`):**
   ```bash
   touch /opt/amir-backups/backup.log && chmod 600 /opt/amir-backups/backup.log
   (crontab -u ubuntu -l 2>/dev/null | grep -v "05-ec2-daily-backup.sh" || true; echo "30 3 * * * /opt/amir-fast-food/infra/aws-prod/scripts/05-ec2-daily-backup.sh >> /opt/amir-backups/backup.log 2>&1") | crontab -u ubuntu -
   crontab -u ubuntu -l
   ls -la /opt/amir-backups/backup.log /opt/amir-certs/renew.log /opt/amir-certs/monitor.log
   ```
2. **Run one live daily backup, test isolated Redis MP-AOF restore, and pull encrypted archive to Windows:**
   ```bash
   /opt/amir-fast-food/infra/aws-prod/scripts/05-ec2-daily-backup.sh
   /opt/amir-fast-food/infra/aws-prod/scripts/08-test-redis-restore-isolated.sh /opt/amir-backups/daily/$(ls -1t /opt/amir-backups/daily | head -n 1)/redis_dump.rdb
   ```
   On Windows PowerShell:
   ```powershell
   .\infra\aws-prod\scripts\06-pull-encrypted-backup-windows.ps1 -AwsIp "32.236.218.23" -SshKeyPath "D:\Downloads\amir-fast-food-key.pem"
   ```
   Verify offline decryption on Windows using your offline private key (`$HOME\.age\amir-fast-food-aws-backup-x25519.key`).
3. **Configure & test external TLS monitoring (REQUIRED — Let's Encrypt discontinued expiry emails on June 4, 2025):**
   - **Monitoring is incomplete until a real external alert channel is configured and tested!**
   - Set `CERT_ALERT_WEBHOOK_URL` in `.env.aws` (e.g., private `ntfy.sh` topic or Discord/Slack webhook) and run a test alert:
     ```bash
     /opt/amir-fast-food/infra/aws-prod/scripts/07-cert-monitor.sh 48 --force-alert "Test TLS alert from 32.236.218.23"
     ```
   - Optionally register `https://32.236.218.23/api` in an external HTTPS/SSL monitor (e.g., UptimeRobot or Red Sift Certificates Lite).
   - Optionally (ONLY after Step 13 passes), you may set `CERT_ALERT_USE_EC2_WAHA=true` in `.env.aws` as a secondary owner WhatsApp alert.

---

### Step 15 — Cut Over Railway `CHATWOOT_BASE_URL` (ONLY After Steps 1–14 Pass)
1. In Railway Dashboard, set:
   `CHATWOOT_BASE_URL=https://32.236.218.23`
2. Open `https://amir-fast-food.vercel.app/` → Customer Support drawer → confirm `GET /api/support/messages` returns `HTTP 200` and a real test message receives a Gemini 3.1 Flash-Lite reply via Chatwoot Inbox 2 + n8n WF2.

---

### Step 16 — Test Reboot Recovery & Rollback Readiness
1. Reboot EC2 (`sudo reboot`), wait ~90s, and run `./scripts/04-ec2-healthcheck.sh` to verify all 8 containers recover healthy (`restart: unless-stopped`).
2. Confirm live Customer Support and WhatsApp bot work with your Windows laptop completely offline/powered off.
3. **Emergency Rollback Procedure (if ever required):**
   - On EC2, stop WAHA first (`docker compose -f docker-compose.aws.yml --env-file .env.aws --profile whatsapp stop waha` — NEVER `-v`).
   - On Windows, restart ONLY local WAHA (`docker compose -f "D:\5th Semester\Web Technologies\AMR Fast Food\infra\local-stack\docker-compose.yml" --env-file "D:\5th Semester\Web Technologies\AMR Fast Food\infra\local-stack\.env.docker" start waha`).
   - Restore previous EC2 DBs (`chatwoot_production_prev_<STAMP>`, `n8n_db_prev_<STAMP>`) or volume snapshots from `/opt/amir-backups/pre-restore-<STAMP>/` if rolling back a restore.

---

## PostgreSQL 16 vs PostgreSQL 17 Note
`n8nio/n8n:2.50.9` logs a compatibility-only warning on PostgreSQL 16 (`Upgrade to Postgres 17 or newer`). PostgreSQL 16 receives upstream security support until November 2028, matches your local database dump byte-for-byte, and is the verified standard version for Chatwoot CE `v3.16.0`. Keep `pgvector/pgvector:pg16` for initial migration; plan a coordinated PostgreSQL 17 upgrade later once AWS production is stable.
