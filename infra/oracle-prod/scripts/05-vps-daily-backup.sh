#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Automated Daily Oracle VPS Backup (Atomic RDB, Verified, AES-256-GCM)
# =============================================================================
# Install in crontab (runs daily at 03:30 Asia/Karachi):
#   crontab -e
#   30 3 * * * /opt/amir-fast-food/infra/oracle-prod/scripts/05-vps-daily-backup.sh >> /opt/amir-backups/backup.log 2>&1
# =============================================================================
set -euo pipefail

PROD_DIR="/opt/amir-fast-food/infra/oracle-prod"
ENV_FILE="${PROD_DIR}/.env.oracle"
BACKUP_BASE="/opt/amir-backups/daily"
ENC_BASE="/opt/amir-backups/encrypted"
STAMP="$(date +%Y-%m-%d_%H%M)"
DEST="${BACKUP_BASE}/${STAMP}"
RETENTION_DAYS=7

mkdir -p "${DEST}" "${ENC_BASE}"
chmod 700 "${BACKUP_BASE}" "${DEST}" "${ENC_BASE}"

PG_USER="$(grep -E '^LOCAL_PG_USER=' "${ENV_FILE}" | cut -d= -f2- | tr -d '\r')"
PG_USER="${PG_USER:-amir_local}"
REDIS_PASS="$(grep -E '^REDIS_PASSWORD=' "${ENV_FILE}" | cut -d= -f2- | tr -d '\r')"
ENC_PASS="$(grep -E '^BACKUP_ENCRYPTION_PASSPHRASE=' "${ENV_FILE}" | cut -d= -f2- | tr -d '\r' || true)"

echo "[$(date -Is)] Starting daily backup -> ${DEST}"

# 1. Online PostgreSQL logical dumps (transactionally consistent) + global roles
docker exec amir-prod-postgres pg_dump -U "${PG_USER}" -Fc -d chatwoot_production > "${DEST}/chatwoot_production.dump"
docker exec amir-prod-postgres pg_dump -U "${PG_USER}" -Fc -d n8n_db > "${DEST}/n8n_db.dump"
docker exec amir-prod-postgres pg_dumpall -U "${PG_USER}" --globals-only > "${DEST}/pg_globals.sql"

# 2. Atomic portable Redis RDB snapshot via redis-cli --rdb (ZERO service interruption,
#    ZERO partial MP-AOF risk while Redis is actively writing!)
docker exec -e "REDISCLI_AUTH=${REDIS_PASS}" amir-prod-redis redis-cli --rdb - > "${DEST}/redis_dump.rdb"

# 3. Application, Caddy config, and IP certificate archives
docker run --rm -v amir_prod_n8n_data:/data:ro -v "${DEST}:/backup" alpine:3.20 tar czf /backup/n8n_data.tar.gz -C /data .
docker run --rm -v amir_prod_chatwoot_storage:/data:ro -v "${DEST}:/backup" alpine:3.20 tar czf /backup/chatwoot_storage.tar.gz -C /data .
docker run --rm -v amir_prod_waha_sessions:/data:ro -v "${DEST}:/backup" alpine:3.20 tar czf /backup/waha_sessions.tar.gz -C /data .
docker run --rm -v amir_prod_caddy_data:/data:ro -v "${DEST}:/backup" alpine:3.20 tar czf /backup/caddy_data.tar.gz -C /data .
docker run --rm -v amir_prod_caddy_config:/data:ro -v "${DEST}:/backup" alpine:3.20 tar czf /backup/caddy_config.tar.gz -C /data .
if [[ -d /opt/amir-certs/live ]]; then
  tar czf "${DEST}/certs_live.tar.gz" -C /opt/amir-certs/live .
fi

# 4. Integrity verification BEFORE deleting any older backups
docker run --rm -v "${DEST}:/backup:ro" pgvector/pgvector:pg16 sh -c "pg_restore --list /backup/chatwoot_production.dump | head -n 5 >/dev/null"
docker run --rm -v "${DEST}:/backup:ro" pgvector/pgvector:pg16 sh -c "pg_restore --list /backup/n8n_db.dump | head -n 5 >/dev/null"
docker run --rm -v "${DEST}:/backup:ro" redis:7.2-alpine redis-check-rdb /backup/redis_dump.rdb >/dev/null
for tgz in n8n_data.tar.gz chatwoot_storage.tar.gz waha_sessions.tar.gz caddy_data.tar.gz caddy_config.tar.gz; do
  tar -tzf "${DEST}/${tgz}" >/dev/null
done
if [[ -f "${DEST}/certs_live.tar.gz" ]]; then
  tar -tzf "${DEST}/certs_live.tar.gz" >/dev/null
fi

# 5. SHA-256 checksums
(cd "${DEST}" && sha256sum *.dump *.sql *.rdb *.tar.gz > SHA256SUMS.txt)
chmod 600 "${DEST}"/*

# 6. Build authenticated AES-256-GCM encrypted bundle (for free SCP pull to your Windows laptop)
if [[ -n "${ENC_PASS}" && "${ENC_PASS}" != GENERATE_* ]]; then
  TMP_BUNDLE="/tmp/amir-bundle-${STAMP}.tar.gz"
  ENC_OUT="${ENC_BASE}/amir-backup-${STAMP}.tar.gz.gcm"
  trap 'rm -f "${TMP_BUNDLE}"' EXIT

  tar czf "${TMP_BUNDLE}" \
    -C "${BACKUP_BASE}" "${STAMP}" \
    -C "${PROD_DIR}" ".env.oracle" "docker-compose.oracle.yml" "caddy/Caddyfile" "n8n/n8n-task-runners.json"

  docker run --rm \
    -e "BACKUP_ENCRYPTION_PASSPHRASE=${ENC_PASS}" \
    -v "${PROD_DIR}/scripts:/scripts:ro" \
    -v "/tmp:/tmp_in:ro" \
    -v "${ENC_BASE}:/enc_out" \
    node:20-alpine3.19 \
    node /scripts/backup-crypto.mjs encrypt "/tmp_in/amir-bundle-${STAMP}.tar.gz" "/enc_out/amir-backup-${STAMP}.tar.gz.gcm"

  rm -f "${TMP_BUNDLE}"
  chmod 600 "${ENC_OUT}"
  (cd "${ENC_BASE}" && sha256sum "amir-backup-${STAMP}.tar.gz.gcm" > "amir-backup-${STAMP}.tar.gz.gcm.sha256")
  find "${ENC_BASE}" -maxdepth 1 -type f -name "amir-backup-*.gcm*" -mtime +"${RETENTION_DAYS}" -delete
fi

# 7. Enforce 7-day local retention ONLY after new backup verified clean
find "${BACKUP_BASE}" -mindepth 1 -maxdepth 1 -type d -mtime +"${RETENTION_DAYS}" -exec rm -rf {} +

echo "[$(date -Is)] Daily backup completed & verified ($(du -sh "${DEST}" | awk '{print $1}'))."
