#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Automated Daily AWS EC2 Backup (Atomic `age` Encryption, Section 5)
# =============================================================================
# Cron Ownership & Log Permissions:
#   - Owner user: `ubuntu` (must be in the `docker` group; NEVER run as root cron
#     so file ownership under /opt/amir-backups stays ubuntu:ubuntu).
#   - Install as user `ubuntu`:
#       touch /opt/amir-backups/backup.log && chmod 600 /opt/amir-backups/backup.log
#       (crontab -u ubuntu -l 2>/dev/null | grep -v "05-ec2-daily-backup.sh" || true; echo "30 3 * * * /opt/amir-fast-food/infra/aws-prod/scripts/05-ec2-daily-backup.sh >> /opt/amir-backups/backup.log 2>&1") | crontab -u ubuntu -
#   - Verify cron & log permissions:
#       crontab -u ubuntu -l && ls -la /opt/amir-backups/backup.log
#
# Guarantees:
#   - Public-key `age` encryption ONLY (`BACKUP_AGE_RECIPIENT=age1...`): EC2 NEVER
#     holds the private decryption key.
#   - Writes encrypted archive and checksum to hidden `.tmp` filenames, verifies
#     both `age-encryption.org/v1` header and SHA-256, and ONLY THEN atomically
#     renames them to their final names (`mv`) so the Windows download script can
#     NEVER observe a partial archive.
#   - On any failure, cleans up `${DEST}`, `${STAGING_DIR}`, and `.tmp` files while
#     preserving all existing verified backups.
#   - Enforces 5-day retention while ALWAYS retaining at least 2 newest verified backups.
# =============================================================================
set -euo pipefail
umask 077

PROD_DIR="/opt/amir-fast-food/infra/aws-prod"
ENV_FILE="${PROD_DIR}/.env.aws"
BACKUP_BASE="/opt/amir-backups/daily"
ENC_BASE="/opt/amir-backups/encrypted"
STAGING_ROOT="/opt/amir-backups/.staging"
LOG_FILE="/opt/amir-backups/backup.log"
STAMP="$(date +%Y-%m-%d_%H%M%S)"
DEST="${BACKUP_BASE}/${STAMP}"
STAGING_DIR="${STAGING_ROOT}/${STAMP}"
ENC_NAME="amir-backup-${STAMP}.tar.gz.age"
ENC_TMP="${ENC_BASE}/.${ENC_NAME}.tmp"
SHA_TMP="${ENC_BASE}/.${ENC_NAME}.sha256.tmp"
ENC_FINAL="${ENC_BASE}/${ENC_NAME}"
SHA_FINAL="${ENC_BASE}/${ENC_NAME}.sha256"
RETENTION_DAYS=5
MIN_KEEP_COUNT=2
BACKUP_COMPLETE=0

if [[ "$(id -un)" != "ubuntu" ]]; then
  echo "WARNING: Expected backup cron owner 'ubuntu', running as '$(id -un)'."
fi

if [[ -f "${LOG_FILE}" ]]; then
  chmod 600 "${LOG_FILE}" 2>/dev/null || true
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "[$(date -Is)] ERROR: Missing ${ENV_FILE}"
  exit 1
fi

if ! command -v age >/dev/null 2>&1; then
  echo "[$(date -Is)] ERROR: 'age' is not installed. Run sudo ./scripts/01-ec2-bootstrap.sh first."
  exit 1
fi

for img in alpine:3.20 pgvector/pgvector:pg16 redis:7.2-alpine; do
  if ! docker image inspect "${img}" >/dev/null 2>&1; then
    echo "[$(date -Is)] ERROR: Required Docker image '${img}' is not present locally. Pull before enabling cron."
    exit 1
  fi
done

read_env() {
  local key="$1"
  grep -E "^${key}=" "${ENV_FILE}" 2>/dev/null | head -n 1 | cut -d= -f2- | tr -d '\r' || true
}

PG_USER="$(read_env LOCAL_PG_USER)"
PG_USER="${PG_USER:-amir_local}"
REDIS_PASS="$(read_env REDIS_PASSWORD)"
AGE_RECIPIENT="$(read_env BACKUP_AGE_RECIPIENT)"

if [[ -z "${AGE_RECIPIENT}" || "${AGE_RECIPIENT}" == *REPLACE_* || ! "${AGE_RECIPIENT}" =~ ^age1[0-9a-z]{58}$ ]]; then
  echo "[$(date -Is)] ERROR: BACKUP_AGE_RECIPIENT in ${ENV_FILE} must be a valid age public key (age1...)."
  echo "Generate a keypair OFFLINE on Windows (age-keygen) and store ONLY the public key (age1...) on EC2."
  exit 1
fi

mkdir -p "${BACKUP_BASE}" "${ENC_BASE}" "${STAGING_ROOT}" "${DEST}" "${STAGING_DIR}"
chmod 700 "${BACKUP_BASE}" "${ENC_BASE}" "${STAGING_ROOT}" "${DEST}" "${STAGING_DIR}"

cleanup_on_exit() {
  local rc=$?
  rm -rf "${STAGING_DIR}" 2>/dev/null || true
  if [[ "${rc}" -ne 0 || "${BACKUP_COMPLETE}" -ne 1 ]]; then
    echo "[$(date -Is)] BACKUP FAILED (exit=${rc}): removing incomplete artifacts (${DEST}, temp .age files); existing good backups preserved."
    rm -rf "${DEST}" "${ENC_TMP}" "${SHA_TMP}" 2>/dev/null || true
  fi
}
trap cleanup_on_exit EXIT

echo "[$(date -Is)] Starting daily AWS EC2 backup (owner=$(id -un)) -> ${DEST}"

# 1. Online PostgreSQL 16 logical dumps (transactionally consistent) + global roles
docker exec amir-prod-postgres pg_dump -U "${PG_USER}" -Fc -d chatwoot_production > "${DEST}/chatwoot_production.dump"
docker exec amir-prod-postgres pg_dump -U "${PG_USER}" -Fc -d n8n_db > "${DEST}/n8n_db.dump"
docker exec amir-prod-postgres pg_dumpall -U "${PG_USER}" --globals-only > "${DEST}/pg_globals.sql"

# 2. Atomic portable Redis 7.2 RDB snapshot (inherited env — ZERO password on CLI argv)
(
  export REDISCLI_AUTH="${REDIS_PASS}"
  docker exec -e REDISCLI_AUTH amir-prod-redis redis-cli --rdb - > "${DEST}/redis_dump.rdb"
)

# 3. Application, Caddy config, and IP certificate archives (streamed to stdout so host ubuntu owns files with umask 077)
docker run --rm -v amir_prod_n8n_data:/data:ro alpine:3.20 tar czf - -C /data . > "${DEST}/n8n_data.tar.gz"
docker run --rm -v amir_prod_chatwoot_storage:/data:ro alpine:3.20 tar czf - -C /data . > "${DEST}/chatwoot_storage.tar.gz"
docker run --rm -v amir_prod_waha_sessions:/data:ro alpine:3.20 tar czf - -C /data . > "${DEST}/waha_sessions.tar.gz"
docker run --rm -v amir_prod_caddy_data:/data:ro alpine:3.20 tar czf - -C /data . > "${DEST}/caddy_data.tar.gz"
docker run --rm -v amir_prod_caddy_config:/data:ro alpine:3.20 tar czf - -C /data . > "${DEST}/caddy_config.tar.gz"
if [[ -d /opt/amir-certs/live ]]; then
  tar czf "${DEST}/certs_live.tar.gz" -C /opt/amir-certs/live .
fi

# 4. Integrity verification BEFORE encrypting or pruning any older backups
docker run --rm -v "${DEST}:/backup:ro" pgvector/pgvector:pg16 sh -c "pg_restore --list /backup/chatwoot_production.dump | head -n 5 >/dev/null"
docker run --rm -v "${DEST}:/backup:ro" pgvector/pgvector:pg16 sh -c "pg_restore --list /backup/n8n_db.dump | head -n 5 >/dev/null"
docker run --rm -v "${DEST}:/backup:ro" redis:7.2-alpine redis-check-rdb /backup/redis_dump.rdb >/dev/null
for tgz in n8n_data.tar.gz chatwoot_storage.tar.gz waha_sessions.tar.gz caddy_data.tar.gz caddy_config.tar.gz; do
  tar -tzf "${DEST}/${tgz}" >/dev/null
done
if [[ -f "${DEST}/certs_live.tar.gz" ]]; then
  tar -tzf "${DEST}/certs_live.tar.gz" >/dev/null
fi

# 5. SHA-256 checksums for plaintext daily dir
(cd "${DEST}" && sha256sum *.dump *.sql *.rdb *.tar.gz > SHA256SUMS.txt)
chmod 600 "${DEST}"/*

# 6. Public-key encrypt full disaster-recovery bundle to hidden .tmp file, verify, then atomic rename
TMP_BUNDLE="${STAGING_DIR}/amir-bundle-${STAMP}.tar.gz"
RECIPIENT_FILE="${STAGING_DIR}/recipient.pub"

printf '%s\n' "${AGE_RECIPIENT}" > "${RECIPIENT_FILE}"
chmod 600 "${RECIPIENT_FILE}"

tar czf "${TMP_BUNDLE}" \
  -C "${BACKUP_BASE}" "${STAMP}" \
  -C "${PROD_DIR}" ".env.aws" "docker-compose.aws.yml" "caddy/Caddyfile" "n8n/n8n-task-runners.json"
chmod 600 "${TMP_BUNDLE}"

age -e -R "${RECIPIENT_FILE}" -o "${ENC_TMP}" "${TMP_BUNDLE}"
rm -rf "${STAGING_DIR}"
chmod 600 "${ENC_TMP}"

# Verify temp encrypted archive is non-empty and begins with valid `age` header
if [[ ! -s "${ENC_TMP}" ]] || ! head -n 1 "${ENC_TMP}" | grep -qx 'age-encryption.org/v1'; then
  echo "[$(date -Is)] ERROR: Encrypted archive ${ENC_TMP} failed age header/size verification!"
  exit 1
fi

# Compute & verify SHA-256 against temp archive BEFORE atomic publication
ENC_HASH="$(sha256sum "${ENC_TMP}" | awk '{print $1}')"
if ! [[ "${ENC_HASH}" =~ ^[0-9a-f]{64}$ ]]; then
  echo "[$(date -Is)] ERROR: Failed to compute valid SHA-256 hash for ${ENC_TMP}."
  exit 1
fi
printf '%s  %s\n' "${ENC_HASH}" "${ENC_NAME}" > "${SHA_TMP}"
chmod 600 "${SHA_TMP}"

# Verify computed hash matches temp file cleanly
VERIFY_HASH="$(sha256sum "${ENC_TMP}" | awk '{print $1}')"
if [[ "${VERIFY_HASH}" != "${ENC_HASH}" ]]; then
  echo "[$(date -Is)] ERROR: Hash mismatch on ${ENC_TMP} before atomic publish!"
  exit 1
fi

# Atomic same-filesystem rename to final filenames (never leaves partial .tar.gz.age visible)
mv -f "${ENC_TMP}" "${ENC_FINAL}"
mv -f "${SHA_TMP}" "${SHA_FINAL}"
(cd "${ENC_BASE}" && sha256sum -c "${ENC_NAME}.sha256" >/dev/null)

BACKUP_COMPLETE=1

# 7. Enforce 5-day retention ONLY after verified atomic publish, ALWAYS keeping >= 2 newest backups
prune_dirs_keep_min() {
  local base="$1"
  local idx=0
  while IFS= read -r dir; do
    [[ -z "${dir}" ]] && continue
    idx=$((idx + 1))
    if (( idx <= MIN_KEEP_COUNT )); then
      continue
    fi
    if [[ -n "$(find "${dir}" -maxdepth 0 -mtime +"${RETENTION_DAYS}" 2>/dev/null)" ]]; then
      rm -rf "${dir}"
    fi
  done < <(ls -1dt "${base}"/*/ 2>/dev/null || true)
}

prune_age_keep_min() {
  local base="$1"
  local idx=0
  while IFS= read -r f; do
    [[ -z "${f}" ]] && continue
    idx=$((idx + 1))
    if (( idx <= MIN_KEEP_COUNT )); then
      continue
    fi
    if [[ -n "$(find "${f}" -maxdepth 0 -mtime +"${RETENTION_DAYS}" 2>/dev/null)" ]]; then
      rm -f "${f}" "${f}.sha256"
    fi
  done < <(ls -1t "${base}"/amir-backup-*.tar.gz.age 2>/dev/null || true)
}

prune_dirs_keep_min "${BACKUP_BASE}"
prune_age_keep_min "${ENC_BASE}"

echo "[$(date -Is)] Daily backup SUCCESS (verified & atomically published: ${ENC_FINAL}, size=$(du -h "${ENC_FINAL}" | awk '{print $1}'))."
