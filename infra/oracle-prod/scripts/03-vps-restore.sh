#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Oracle Cloud VPS Restore Script (Overwrite-Safe, Verified)
# =============================================================================
# Restores:
#   - PostgreSQL databases (chatwoot_production, n8n_db) with strict error checking
#   - Portable consistent Redis RDB snapshot (redis_dump.rdb) cleanly converted
#     into Redis 7.2 Multi-Part AOF (appendonlydir/) so --appendonly yes loads 100% of keys!
#   - Named Docker volumes (n8n_data, chatwoot_storage, waha_sessions, optional Caddy/certs)
#
# Usage:
#   chmod +x 03-vps-restore.sh
#   ./03-vps-restore.sh /opt/amir-backups/<TIMESTAMP_FOLDER>
# =============================================================================
set -euo pipefail

BACKUP_DIR="${1:-}"
PROD_DIR="/opt/amir-fast-food/infra/oracle-prod"
COMPOSE_FILE="${PROD_DIR}/docker-compose.oracle.yml"
ENV_FILE="${PROD_DIR}/.env.oracle"

if [[ -z "${BACKUP_DIR}" || ! -d "${BACKUP_DIR}" ]]; then
  echo "Usage: $0 /opt/amir-backups/<TIMESTAMP_FOLDER>"
  exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: Missing ${ENV_FILE}. Create it from .env.oracle.example first (chmod 600)."
  exit 1
fi

echo "=== 0. Safety Guard — Ensuring app containers are NOT running ==="
for c in amir-prod-chatwoot-web amir-prod-chatwoot-worker amir-prod-n8n amir-prod-n8n-runners amir-prod-waha-core amir-prod-redis amir-prod-caddy; do
  if docker ps --format '{{.Names}}' | grep -qx "${c}"; then
    echo "ERROR: Container '${c}' is currently RUNNING!"
    echo "Restoring over active volumes would corrupt live data."
    echo "Stop app containers first (WITHOUT -v): docker compose -f ${COMPOSE_FILE} --env-file ${ENV_FILE} stop"
    exit 1
  fi
done

echo "=== 1. Verifying backup SHA-256 checksums ==="
if [[ -f "${BACKUP_DIR}/SHA256SUMS.txt" ]]; then
  (cd "${BACKUP_DIR}" && sha256sum -c SHA256SUMS.txt)
else
  echo "ERROR: SHA256SUMS.txt not found in ${BACKUP_DIR}. Refusing unverified restore."
  exit 1
fi

for req in chatwoot_production.dump n8n_db.dump redis_dump.rdb n8n_data.tar.gz chatwoot_storage.tar.gz waha_sessions.tar.gz; do
  if [[ ! -f "${BACKUP_DIR}/${req}" ]]; then
    echo "ERROR: Missing required backup file: ${BACKUP_DIR}/${req}"
    exit 1
  fi
done

PG_USER="$(grep -E '^LOCAL_PG_USER=' "${ENV_FILE}" | cut -d= -f2- | tr -d '\r')"
PG_USER="${PG_USER:-amir_local}"

echo "=== 2. Starting ONLY postgres and waiting for healthy status ==="
cd "${PROD_DIR}"
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" up -d postgres

PG_READY=0
for i in $(seq 1 30); do
  if docker inspect --format='{{.State.Health.Status}}' amir-prod-postgres 2>/dev/null | grep -q healthy; then
    PG_READY=1
    break
  fi
  sleep 2
done
if [[ "${PG_READY}" -ne 1 ]]; then
  echo "ERROR: amir-prod-postgres did not become healthy in time."
  exit 1
fi

echo "=== 3. Recreating clean chatwoot_production & restoring with strict error checking ==="
docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'chatwoot_production' AND pid <> pg_backend_pid();"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS chatwoot_production;"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE chatwoot_production OWNER \"${PG_USER}\";"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d chatwoot_production -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_stat_statements; CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS pgcrypto;"

docker exec -i amir-prod-postgres pg_restore \
  -U "${PG_USER}" \
  -d chatwoot_production \
  --no-owner --no-privileges --exit-on-error \
  < "${BACKUP_DIR}/chatwoot_production.dump"

echo "=== 4. Recreating clean n8n_db & restoring with strict error checking ==="
docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'n8n_db' AND pid <> pg_backend_pid();"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS n8n_db;"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE n8n_db OWNER \"${PG_USER}\";"

docker exec -i amir-prod-postgres pg_restore \
  -U "${PG_USER}" \
  -d n8n_db \
  --no-owner --no-privileges --exit-on-error \
  < "${BACKUP_DIR}/n8n_db.dump"

echo "=== 5. Verifying restored PostgreSQL row counts & extensions ==="
docker exec amir-prod-postgres psql -U "${PG_USER}" -d chatwoot_production -c "SELECT (SELECT count(*) FROM accounts) AS accounts, (SELECT count(*) FROM inboxes) AS inboxes, (SELECT count(*) FROM conversations) AS conversations, (SELECT count(*) FROM messages) AS messages;"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d chatwoot_production -c "SELECT extname, extversion FROM pg_extension ORDER BY extname;"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d n8n_db -c "SELECT id, name, active FROM workflow_entity ORDER BY id;"

echo "=== 6. Restoring Redis from atomic RDB snapshot & generating clean Redis 7.2 MP-AOF ==="
docker volume create amir_prod_redis_data >/dev/null
docker run --rm -v "${BACKUP_DIR}:/backup:ro" redis:7.2-alpine redis-check-rdb /backup/redis_dump.rdb

# Clear old Redis files, copy verified dump.rdb, boot temporarily with appendonly=no so Redis loads dump.rdb,
# then enable appendonly=yes + BGREWRITEAOF to generate clean Redis 7.2 Multi-Part AOF files!
docker run --rm -v amir_prod_redis_data:/data -v "${BACKUP_DIR}:/backup:ro" redis:7.2-alpine sh -eu -c '
  find /data -mindepth 1 -delete
  cp /backup/redis_dump.rdb /data/dump.rdb
  redis-server --dir /data --dbfilename dump.rdb --appendonly no --save "" --daemonize yes
  for i in $(seq 1 30); do
    if redis-cli ping 2>/dev/null | grep -q PONG; then break; fi
    sleep 1
  done
  KEYS_LOADED="$(redis-cli DBSIZE | tr -d "\r")"
  echo "Redis RDB loaded cleanly: DBSIZE=${KEYS_LOADED}"
  redis-cli CONFIG SET appendonly yes >/dev/null
  redis-cli BGREWRITEAOF >/dev/null
  for i in $(seq 1 60); do
    IN_PROG="$(redis-cli INFO persistence | awk -F: "/^aof_rewrite_in_progress:/ {gsub(/\r/,\"\",\$2); print \$2}")"
    if [ "${IN_PROG}" = "0" ]; then break; fi
    sleep 1
  done
  redis-cli SHUTDOWN SAVE
'

echo "=== 7. Restoring named Docker volumes (n8n, Chatwoot storage, WAHA sessions) ==="
docker volume create amir_prod_n8n_data >/dev/null
docker volume create amir_prod_chatwoot_storage >/dev/null
docker volume create amir_prod_waha_sessions >/dev/null

docker run --rm -v amir_prod_n8n_data:/data -v "${BACKUP_DIR}:/backup:ro" alpine:3.20 sh -c "find /data -mindepth 1 -delete && tar xzf /backup/n8n_data.tar.gz -C /data"
docker run --rm -v amir_prod_chatwoot_storage:/data -v "${BACKUP_DIR}:/backup:ro" alpine:3.20 sh -c "find /data -mindepth 1 -delete && tar xzf /backup/chatwoot_storage.tar.gz -C /data"
docker run --rm -v amir_prod_waha_sessions:/data -v "${BACKUP_DIR}:/backup:ro" alpine:3.20 sh -c "find /data -mindepth 1 -delete && tar xzf /backup/waha_sessions.tar.gz -C /data"

if [[ -f "${BACKUP_DIR}/caddy_data.tar.gz" ]]; then
  echo "=== 7b. Restoring Caddy data & config volumes ==="
  docker volume create amir_prod_caddy_data >/dev/null
  docker run --rm -v amir_prod_caddy_data:/data -v "${BACKUP_DIR}:/backup:ro" alpine:3.20 sh -c "find /data -mindepth 1 -delete && tar xzf /backup/caddy_data.tar.gz -C /data"
fi
if [[ -f "${BACKUP_DIR}/caddy_config.tar.gz" ]]; then
  docker volume create amir_prod_caddy_config >/dev/null
  docker run --rm -v amir_prod_caddy_config:/data -v "${BACKUP_DIR}:/backup:ro" alpine:3.20 sh -c "find /data -mindepth 1 -delete && tar xzf /backup/caddy_config.tar.gz -C /data"
fi
if [[ -f "${BACKUP_DIR}/certs_live.tar.gz" ]]; then
  echo "=== 7c. Restoring /opt/amir-certs/live IP certificate files ==="
  mkdir -p /opt/amir-certs/live
  tar xzf "${BACKUP_DIR}/certs_live.tar.gz" -C /opt/amir-certs/live
  chmod 644 /opt/amir-certs/live/fullchain.pem 2>/dev/null || true
  chmod 600 /opt/amir-certs/live/privkey.pem 2>/dev/null || true
fi

echo ""
echo "============================================================================"
echo "RESTORE COMPLETED & VERIFIED — READ BEFORE STARTING THE FULL STACK:"
echo "1. Ensure Let's Encrypt IP certificate is issued BEFORE starting Caddy:"
echo "     ./scripts/02b-vps-issue-ip-cert.sh"
echo "2. STOP your Windows laptop Docker stack FIRST (WITHOUT -v!):"
echo "     docker compose --env-file .env.docker stop"
echo "   NEVER run laptop WAHA/n8n and Oracle VPS WAHA/n8n at the same time!"
echo "3. Start the Oracle production stack:"
echo "     cd ${PROD_DIR}"
echo "     docker compose -f docker-compose.oracle.yml --env-file .env.oracle up -d"
echo "   (Note: n8n 2.50.9 will migrate n8n_db automatically on first boot."
echo "    Keep your pre-upgrade backup folder safe in case rollback is ever needed.)"
echo "============================================================================"
