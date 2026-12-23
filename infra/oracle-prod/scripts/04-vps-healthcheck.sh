#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Oracle Cloud VPS Health Check, Idle & Cert Monitor (Zero Secrets)
# =============================================================================
set -euo pipefail

PROD_DIR="/opt/amir-fast-food/infra/oracle-prod"
ENV_FILE="${PROD_DIR}/.env.oracle"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: Missing ${ENV_FILE}"
  exit 1
fi

PG_USER="$(grep -E '^LOCAL_PG_USER=' "${ENV_FILE}" | cut -d= -f2- | tr -d '\r')"
PG_USER="${PG_USER:-amir_local}"
ORACLE_PUBLIC_IP="$(grep -E '^ORACLE_PUBLIC_IP=' "${ENV_FILE}" | cut -d= -f2- | tr -d '\r')"
WAHA_KEY="$(grep -E '^WAHA_API_KEY=' "${ENV_FILE}" | cut -d= -f2- | tr -d '\r')"
REDIS_PASS="$(grep -E '^REDIS_PASSWORD=' "${ENV_FILE}" | cut -d= -f2- | tr -d '\r')"

echo "=== 1. System Resources & Oracle Idle-Reclamation Watch ==="
free -h
MEM_PCT="$(free | awk '/Mem:/ {printf "%.1f", ($3/$2)*100}')"
echo "Memory Utilization Now: ${MEM_PCT}% (Oracle Always Free idle threshold: <20% CPU, Net, AND Mem for 7 continuous days)"
df -h /

echo ""
echo "=== 2. Docker Containers (Expected: 8 Running) & Memory Usage ==="
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
echo ""
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"

echo ""
echo "=== 3. PostgreSQL Databases ==="
docker exec amir-prod-postgres psql -U "${PG_USER}" -d chatwoot_production -tAc "SELECT 'chatwoot_conversations=' || count(*) FROM conversations;"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d n8n_db -tAc "SELECT id || '|active=' || active FROM workflow_entity ORDER BY id;"

echo ""
echo "=== 4. Redis Persistence & Key Count ==="
docker exec -e "REDISCLI_AUTH=${REDIS_PASS}" amir-prod-redis redis-cli ping
echo -n "appendonly="
docker exec -e "REDISCLI_AUTH=${REDIS_PASS}" amir-prod-redis redis-cli CONFIG GET appendonly | tail -n 1
echo -n "DBSIZE="
docker exec -e "REDISCLI_AUTH=${REDIS_PASS}" amir-prod-redis redis-cli DBSIZE

echo ""
echo "=== 5. Internal Service Endpoints & Patched Versions ==="
echo -n "Chatwoot local /api:    "
curl -fsS http://127.0.0.1:3005/api | head -c 120; echo ""
echo -n "n8n version:            "
docker exec amir-prod-n8n n8n --version
echo -n "n8n local /healthz:     "
curl -fsS http://127.0.0.1:5678/healthz; echo ""
echo -n "n8n-runners status:     "
docker inspect --format='{{.State.Status}} (health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}})' amir-prod-n8n-runners
echo -n "WAHA session status:    "
curl -fsS -H "X-Api-Key: ${WAHA_KEY}" http://127.0.0.1:3008/api/sessions/default | jq -c '{name, status, engine: .engine.engine, webhooks: (.config.webhooks | length)}'

echo ""
echo "=== 6. Public IP HTTPS Endpoint & Short-Lived IP Certificate Monitor ==="
if [[ -n "${ORACLE_PUBLIC_IP}" && "${ORACLE_PUBLIC_IP}" != REPLACE_* ]]; then
  echo -n "HTTP->HTTPS redirect check: "
  curl -sI "http://${ORACLE_PUBLIC_IP}/" | grep -i '^location:' | head -n 1 || echo "NO REDIRECT"
  echo -n "HTTPS https://${ORACLE_PUBLIC_IP}/api: "
  curl -fsS "https://${ORACLE_PUBLIC_IP}/api" | head -c 120; echo ""
  "${PROD_DIR}/scripts/07-cert-monitor.sh" 48 || true
fi

echo ""
echo "=== 7. Railway Backend Reachability ==="
curl -fsS https://amirfastfood-production.up.railway.app/health | jq -c '{ok, integrations}'
echo ""
echo "=== Health Check Finished ==="
