#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — AWS EC2 Health Check, Resource & Cert Monitor (Zero Secrets)
# =============================================================================
set -euo pipefail

PROD_DIR="/opt/amir-fast-food/infra/aws-prod"
ENV_FILE="${PROD_DIR}/.env.aws"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: Missing ${ENV_FILE}"
  exit 1
fi

read_env() {
  local key="$1"
  grep -E "^${key}=" "${ENV_FILE}" 2>/dev/null | head -n 1 | cut -d= -f2- | tr -d '\r' || true
}

PG_USER="$(read_env LOCAL_PG_USER)"
PG_USER="${PG_USER:-amir_local}"
AWS_PUBLIC_IP="$(read_env AWS_PUBLIC_IP)"
WAHA_KEY="$(read_env WAHA_API_KEY)"
REDIS_PASS="$(read_env REDIS_PASSWORD)"

echo "=== 1. AWS EC2 System Resources (m7i-flex.large: 2 vCPU, 8 GiB RAM, 50 GiB gp3) ==="
free -h
MEM_PCT="$(free | awk '/Mem:/ {printf "%.1f", ($3/$2)*100}')"
DISK_PCT="$(df / | awk 'NR==2 {gsub(/%/, "", $5); print $5}')"
echo "Memory Utilization: ${MEM_PCT}%"
df -h /
if (( DISK_PCT >= 80 )); then
  echo "WARNING: Root volume (50 GiB gp3) is ${DISK_PCT}% full (>= 80%). Prune old backups or unused Docker images!"
fi

echo ""
echo "=== 2. Docker Containers (7 Core, or 8 After WAHA Handoff) & Memory Usage ==="
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
echo ""
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"

echo ""
echo "=== 3. PostgreSQL 16 Databases, Workflows & WAHA Dedup Table ==="
docker exec amir-prod-postgres psql -U "${PG_USER}" -d chatwoot_production -tAc "SELECT 'chatwoot_conversations=' || count(*) || ',messages=' || (SELECT count(*) FROM messages) FROM conversations;"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d n8n_db -tAc "SELECT id || '|active=' || active || '|name=' || name FROM workflow_entity ORDER BY id;"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d n8n_db -tAc "SELECT 'pg_dedup_cred=' || count(*) FROM credentials_entity WHERE id='amirLocalPgDedup01';"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d n8n_db -tAc "SELECT 'waha_dedup_table=' || count(*) FROM information_schema.tables WHERE table_schema='amir_runtime' AND table_name='waha_message_dedup';"

echo ""
echo "=== 4. Redis 7.2 Persistence & Key Count (No Password on CLI Args) ==="
(
  export REDISCLI_AUTH="${REDIS_PASS}"
  docker exec -e REDISCLI_AUTH amir-prod-redis redis-cli ping
  echo -n "appendonly="
  docker exec -e REDISCLI_AUTH amir-prod-redis redis-cli CONFIG GET appendonly | tail -n 1
  echo -n "DBSIZE="
  docker exec -e REDISCLI_AUTH amir-prod-redis redis-cli DBSIZE
)

echo ""
echo "=== 5. Internal Service Endpoints & Patched Versions ==="
echo -n "Chatwoot local /api:    "
curl -fsS http://127.0.0.1:3005/api | head -c 140; echo ""
echo -n "Chatwoot worker health: "
docker inspect --format='{{.State.Status}} (health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}})' amir-prod-chatwoot-worker
echo -n "n8n version:            "
docker exec amir-prod-n8n n8n --version
echo -n "n8n local /healthz:     "
curl -fsS http://127.0.0.1:5678/healthz; echo ""
echo -n "n8n-runners status:     "
docker inspect --format='{{.State.Status}} (health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}})' amir-prod-n8n-runners
if docker ps --format '{{.Names}}' | grep -qx 'amir-prod-waha-core'; then
  echo -n "WAHA session status:    "
  curl -fsS -H "X-Api-Key: ${WAHA_KEY}" http://127.0.0.1:3008/api/sessions/default | jq -c '{name, status, engine: .engine.engine, webhooks: (.config.webhooks | length)}'
else
  echo "WAHA session status:    NOT STARTED (gated by Compose profile 'whatsapp'; start via 03b-ec2-start-waha.sh after stopping local WAHA)"
fi

echo ""
echo "=== 6. Public HTTPS Endpoint & Short-Lived IP Certificate Monitor ==="
if [[ -n "${AWS_PUBLIC_IP}" && "${AWS_PUBLIC_IP}" != REPLACE_* ]]; then
  echo -n "HTTP->HTTPS redirect check: "
  curl -sI "http://${AWS_PUBLIC_IP}/" | grep -i '^location:' | head -n 1 || echo "NO REDIRECT"
  echo -n "HTTPS https://${AWS_PUBLIC_IP}/api: "
  curl -fsS "https://${AWS_PUBLIC_IP}/api" | head -c 140; echo ""
  "${PROD_DIR}/scripts/07-cert-monitor.sh" 48 || true
fi

echo ""
echo "=== 7. Cron Ownership & Log Permissions (Owner: ubuntu) ==="
crontab -u ubuntu -l 2>/dev/null | grep -E "run-acme-renew|07-cert-monitor|05-ec2-daily-backup" || echo "  (No amir cron entries installed for ubuntu yet)"
for logf in /opt/amir-backups/backup.log /opt/amir-certs/renew.log /opt/amir-certs/monitor.log; do
  if [[ -f "${logf}" ]]; then
    ls -la "${logf}"
  fi
done

echo ""
echo "=== 8. Railway Backend Reachability ==="
curl -fsS https://amirfastfood-production.up.railway.app/health | jq -c '{ok, integrations}'
echo ""
echo "=== Health Check Finished ==="
