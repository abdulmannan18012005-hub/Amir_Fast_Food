#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — AWS EC2 Staged Restore Script with Rollback (Section 3 & 4)
# =============================================================================
# Guarantees & Honest Scope:
#   - PostgreSQL database switches use atomic `ALTER DATABASE ... RENAME TO` and
#     preserve every previous live database under a unique timestamped name
#     (`<db>_prev_<STAMP>`) — NEVER deleting any pre-existing `*_prev*` recovery DB.
#   - On any error during database switching, volume switching, or post-switch
#     verification, rollback inspects actual PostgreSQL `pg_database` state (not
#     relying solely on post-function flags) and reverts both databases and any
#     replaced Docker volumes, reporting clearly whether rollback succeeded or
#     manual recovery is required.
#   - Docker named volume swaps cannot be hardware-atomic across multiple volumes,
#     so this script:
#       1. Pre-validates ALL backup checksums, dumps, Redis RDB, and tar archives
#          BEFORE modifying any live database or volume.
#       2. Stages & validates ALL restored data separately (staging PG DBs, staged
#          Redis MP-AOF conversion with full 11-step verification, and staged volume
#          directories) BEFORE switching any live state.
#       3. Snapshots & verifies ALL existing non-empty live Docker volumes into
#          /opt/amir-backups/pre-restore-<STAMP>/ (with SHA256SUMS.txt) BEFORE
#          replacing any live volume.
#       4. Executes tracked switching + post-switch verification, and automatically
#          rolls back BOTH switched databases AND any replaced volumes on ANY error,
#          explicitly reporting whether rollback succeeded or manual recovery is needed.
#       5. Never deletes `*_prev` databases or pre-restore volume snapshots automatically.
#       6. Never starts WAHA or app containers automatically.
#
# Usage:
#   chmod +x 03-ec2-restore.sh
#   ./03-ec2-restore.sh /opt/amir-backups/<TIMESTAMP_FOLDER>
# =============================================================================
set -euo pipefail
umask 077

BACKUP_DIR="${1:-}"
PROD_DIR="/opt/amir-fast-food/infra/aws-prod"
COMPOSE_FILE="${PROD_DIR}/docker-compose.aws.yml"
ENV_FILE="${PROD_DIR}/.env.aws"
STAMP="$(date +%Y-%m-%d_%H%M%S)"
PRE_RESTORE_DIR="/opt/amir-backups/pre-restore-${STAMP}"
STAGE_ROOT="/opt/amir-backups/.restore-stage-${STAMP}"

if [[ -z "${BACKUP_DIR}" || ! -d "${BACKUP_DIR}" ]]; then
  echo "Usage: $0 /opt/amir-backups/<TIMESTAMP_FOLDER>"
  exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: Missing ${ENV_FILE}. Create it from .env.aws.example first (chmod 600)."
  exit 1
fi

read_env() {
  local key="$1"
  grep -E "^${key}=" "${ENV_FILE}" 2>/dev/null | head -n 1 | cut -d= -f2- | tr -d '\r' || true
}

PG_USER="$(read_env LOCAL_PG_USER)"
PG_USER="${PG_USER:-amir_local}"
REDIS_PASS="$(read_env REDIS_PASSWORD)"

# B4: Enforce URL-safe REDIS_PASSWORD before touching any service
if [[ -z "${REDIS_PASS}" || "${REDIS_PASS}" == COPY_* ]]; then
  echo "ERROR: REDIS_PASSWORD is not configured in ${ENV_FILE}."
  exit 1
fi
if ! [[ "${REDIS_PASS}" =~ ^[A-Za-z0-9._~-]+$ ]]; then
  echo "ERROR: REDIS_PASSWORD in ${ENV_FILE} contains URL-unsafe characters (e.g. @ : / # % ? &)."
  echo "Chatwoot embeds REDIS_PASSWORD in REDIS_URL. Use only [A-Za-z0-9._~-]+."
  exit 1
fi

# Rollback & unique per-execution staging state tracking
RESTORE_COMMITTED=0
DB_SWITCH_PHASE_ENTERED=0
HAD_LIVE_CW_DB=0
HAD_LIVE_N8N_DB=0
CW_PREV_DB="chatwoot_production_prev_${STAMP}"
N8N_PREV_DB="n8n_db_prev_${STAMP}"
CW_STAGE_DB="chatwoot_production_restore_${STAMP}"
N8N_STAGE_DB="n8n_db_restore_${STAMP}"
CW_STAGE_CREATED=0
N8N_STAGE_CREATED=0
declare -a REPLACED_VOLUMES=()
declare -A VOLUME_HAD_SNAPSHOT=()

# Enforce PostgreSQL 63-byte identifier limit (NAMEDATALEN - 1) on all generated DB names,
# including worst-case _failed_<STAMP>_<PID> fallback identifiers.
for id_check in \
  "${CW_PREV_DB}" \
  "${N8N_PREV_DB}" \
  "${CW_STAGE_DB}" \
  "${N8N_STAGE_DB}" \
  "chatwoot_production_failed_${STAMP}_$$" \
  "n8n_db_failed_${STAMP}_$$"; do
  if (( ${#id_check} > 63 )); then
    echo "ERROR: Generated PostgreSQL identifier '${id_check}' exceeds 63-byte limit (${#id_check} bytes)."
    exit 1
  fi
done

# Queries pg_database and prints '0' or '1'; returns non-zero if psql fails or output is invalid.
pg_db_count() {
  local name="$1"
  local cnt
  cnt="$(docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -tAc "SELECT count(*) FROM pg_database WHERE datname='${name}';" 2>/dev/null)" || return 1
  cnt="$(printf '%s' "${cnt}" | tr -d '[:space:]')"
  [[ "${cnt}" == "0" || "${cnt}" == "1" ]] || return 1
  printf '%s' "${cnt}"
}

# Drops ONLY a staging DB created by THIS execution (never fixed or pre-existing DBs).
cleanup_own_staging_db() {
  local stage_db="$1"
  local created_flag="$2"
  if [[ "${created_flag}" -ne 1 ]]; then
    return 0
  fi
  if ! docker ps --format '{{.Names}}' | grep -qx 'amir-prod-postgres'; then
    return 0
  fi
  if [[ "$(pg_db_count "${stage_db}" || echo err)" == "1" ]]; then
    docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 \
      -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${stage_db}' AND pid <> pg_backend_pid();" >/dev/null 2>&1 || true
    if ! docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE \"${stage_db}\";" >/dev/null 2>&1; then
      echo "  [Cleanup WARN] Could not drop temporary staging database '${stage_db}' created by this run."
    fi
  fi
}

# Inspects ACTUAL live pg_database catalog state (handles failure at ANY step of a swap:
# after old DB renamed to prev, after staging DB renamed to live, or during the 2nd DB swap).
rollback_database() {
  local db="$1"
  local prev_db="$2"
  local stage_db="$3"
  local had_live="$4"
  local stage_created="$5"
  local failed_db="${db}_failed_${STAMP}"

  echo "  [Rollback] Inspecting actual PostgreSQL state for '${db}' (prev='${prev_db}', stage='${stage_db}', had_live=${had_live})..."
  local has_prev has_curr has_stage
  if ! has_prev="$(pg_db_count "${prev_db}")" || ! has_curr="$(pg_db_count "${db}")" || ! has_stage="$(pg_db_count "${stage_db}")"; then
    echo "  [Rollback ERROR] Unable to query pg_database for '${db}' state!"
    return 1
  fi

  if [[ "${has_prev}" -eq 1 ]]; then
    # Original live DB was moved to ${prev_db} during this run — restore it back to ${db}.
    if ! docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 \
      -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${db}', '${prev_db}', '${stage_db}') AND pid <> pg_backend_pid();" >/dev/null; then
      echo "  [Rollback ERROR] Failed to terminate active connections for '${db}', '${prev_db}', or '${stage_db}'!"
      return 1
    fi

    local moved_partial=0
    if [[ "${has_curr}" -eq 1 ]]; then
      local failed_cnt
      if ! failed_cnt="$(pg_db_count "${failed_db}")"; then
        echo "  [Rollback ERROR] Unable to verify whether '${failed_db}' already exists!"
        return 1
      fi
      if [[ "${failed_cnt}" -eq 1 ]]; then
        failed_db="${db}_failed_${STAMP}_$$"
        if ! failed_cnt="$(pg_db_count "${failed_db}")"; then
          echo "  [Rollback ERROR] Unable to verify whether '${failed_db}' already exists!"
          return 1
        fi
        if [[ "${failed_cnt}" -eq 1 ]]; then
          echo "  [Rollback ERROR] Target failed-database name '${failed_db}' already exists; refusing to overwrite!"
          return 1
        fi
      fi
      echo "  [Rollback] Moving partial/failed '${db}' -> '${failed_db}' (preserved for inspection)..."
      if ! docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 \
        -c "ALTER DATABASE \"${db}\" RENAME TO \"${failed_db}\";" >/dev/null; then
        echo "  [Rollback ERROR] PostgreSQL rename failed for partial '${db}' -> '${failed_db}'!"
        return 1
      fi
      if [[ "$(pg_db_count "${db}" || echo err)" != "0" ]]; then
        echo "  [Rollback ERROR] Verification failed: partial '${db}' still exists after rename to '${failed_db}'!"
        return 1
      fi
      if [[ "$(pg_db_count "${failed_db}" || echo err)" != "1" ]]; then
        echo "  [Rollback ERROR] Verification failed: '${failed_db}' does not exist after moving partial '${db}'!"
        return 1
      fi
      moved_partial=1
    fi

    echo "  [Rollback] Restoring '${prev_db}' -> '${db}'..."
    if ! docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 \
      -c "ALTER DATABASE \"${prev_db}\" RENAME TO \"${db}\";" >/dev/null; then
      echo "  [Rollback ERROR] PostgreSQL rename failed for '${prev_db}' -> '${db}'!"
      return 1
    fi
    if [[ "$(pg_db_count "${db}" || echo err)" != "1" ]]; then
      echo "  [Rollback ERROR] Verification failed: original '${db}' does not exist after restoring '${prev_db}'!"
      return 1
    fi
    if [[ "$(pg_db_count "${prev_db}" || echo err)" != "0" ]]; then
      echo "  [Rollback ERROR] Verification failed: previous database '${prev_db}' still exists after restoration!"
      return 1
    fi
    if [[ "${moved_partial}" -eq 1 && "$(pg_db_count "${failed_db}" || echo err)" != "1" ]]; then
      echo "  [Rollback ERROR] Verification failed: moved partial database '${failed_db}' does not exist!"
      return 1
    fi
    if [[ "${moved_partial}" -eq 1 ]]; then
      echo "  [Rollback] Verified: '${db}' restored, '${prev_db}' no longer exists, and '${failed_db}' is preserved."
    else
      echo "  [Rollback] Verified: '${db}' restored and '${prev_db}' no longer exists."
    fi
  elif [[ "${had_live}" -eq 0 && "${has_curr}" -eq 1 ]]; then
    # Fresh cluster had no ${db} prior to this run, yet ${stage_db} was already renamed to ${db}.
    if ! docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 \
      -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${db}', '${stage_db}') AND pid <> pg_backend_pid();" >/dev/null; then
      echo "  [Rollback ERROR] Failed to terminate active connections to '${db}' or '${stage_db}'!"
      return 1
    fi
    local failed_cnt
    if ! failed_cnt="$(pg_db_count "${failed_db}")"; then
      echo "  [Rollback ERROR] Unable to verify whether '${failed_db}' already exists!"
      return 1
    fi
    if [[ "${failed_cnt}" -eq 1 ]]; then
      failed_db="${db}_failed_${STAMP}_$$"
      if ! failed_cnt="$(pg_db_count "${failed_db}")"; then
        echo "  [Rollback ERROR] Unable to verify whether '${failed_db}' already exists!"
        return 1
      fi
      if [[ "${failed_cnt}" -eq 1 ]]; then
        echo "  [Rollback ERROR] Target failed-database name '${failed_db}' already exists; refusing to overwrite!"
        return 1
      fi
    fi
    echo "  [Rollback] Moving newly switched '${db}' -> '${failed_db}' (cluster had no prior '${db}')..."
    if ! docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 \
      -c "ALTER DATABASE \"${db}\" RENAME TO \"${failed_db}\";" >/dev/null; then
      echo "  [Rollback ERROR] PostgreSQL rename failed for '${db}' -> '${failed_db}'!"
      return 1
    fi
    if [[ "$(pg_db_count "${db}" || echo err)" != "0" ]]; then
      echo "  [Rollback ERROR] Verification failed: original '${db}' still exists after rename to '${failed_db}'!"
      return 1
    fi
    if [[ "$(pg_db_count "${failed_db}" || echo err)" != "1" ]]; then
      echo "  [Rollback ERROR] Verification failed: '${failed_db}' does not exist after rename!"
      return 1
    fi
    echo "  [Rollback] Verified: '${db}' no longer exists and '${failed_db}' is preserved."
  elif [[ "${had_live}" -eq 1 && "${has_curr}" -eq 0 ]]; then
    echo "  [Rollback ERROR] Inconsistent state: '${db}' existed before switch (had_live=1), but neither '${db}' nor '${prev_db}' exists now!"
    return 1
  else
    echo "  [Rollback] Original '${db}' was not moved (has_prev=0, has_curr=${has_curr}, had_live=${had_live}) — untouched."
  fi

  # Remove ONLY temporary staging DB created by THIS execution; NEVER drop any *_prev* or *_failed* DBs.
  if [[ "${stage_created}" -eq 1 && "${has_stage}" -eq 1 ]]; then
    cleanup_own_staging_db "${stage_db}" "${stage_created}"
  fi
  return 0
}

rollback_volume() {
  local vol="$1"
  echo "  [Rollback] Reverting Docker volume '${vol}'..."
  if [[ "${VOLUME_HAD_SNAPSHOT[${vol}]:-0}" -eq 1 ]]; then
    docker run --rm -v "${vol}:/data" -v "${PRE_RESTORE_DIR}:/pre:ro" alpine:3.20 \
      sh -eu -c "find /data -mindepth 1 -delete && tar xzf /pre/${vol}.tar.gz -C /data"
  else
    docker run --rm -v "${vol}:/data" alpine:3.20 sh -eu -c 'find /data -mindepth 1 -delete'
  fi
}

remove_stage_root() {
  if [[ -d "${STAGE_ROOT}" ]]; then
    rm -rf "${STAGE_ROOT}" 2>/dev/null || docker run --rm -v "${STAGE_ROOT}:/stage" alpine:3.20 sh -c 'rm -rf /stage/*' >/dev/null 2>&1 || true
    rm -rf "${STAGE_ROOT}" 2>/dev/null || true
  fi
}

cleanup_and_rollback() {
  local rc=$?
  remove_stage_root

  if [[ "${rc}" -eq 0 && "${RESTORE_COMMITTED}" -eq 1 ]]; then
    return 0
  fi

  echo ""
  echo "============================================================================"
  echo "ERROR: Restore failed (exit=${rc}) BEFORE full verification completed."

  if [[ "${DB_SWITCH_PHASE_ENTERED}" -eq 0 && "${#REPLACED_VOLUMES[@]}" -eq 0 ]]; then
    echo "ROLLBACK STATUS: NO LIVE DATA WAS MODIFIED."
    set +e
    cleanup_own_staging_db "${CW_STAGE_DB}" "${CW_STAGE_CREATED}"
    cleanup_own_staging_db "${N8N_STAGE_DB}" "${N8N_STAGE_CREATED}"
    echo "Existing live databases and Docker volumes remain 100% untouched."
    echo "============================================================================"
    return "${rc}"
  fi

  echo "Initiating state-inspected automatic rollback of databases and replaced volumes..."
  local rb_failed=0

  set +e
  # 1. Roll back any replaced Docker volumes (in reverse order)
  for (( idx=${#REPLACED_VOLUMES[@]}-1; idx>=0; idx-- )); do
    vol="${REPLACED_VOLUMES[${idx}]}"
    if ! rollback_volume "${vol}"; then
      echo "  [Rollback ERROR] Failed to restore volume '${vol}' from ${PRE_RESTORE_DIR}/${vol}.tar.gz!"
      rb_failed=1
    fi
  done

  # 2. Inspect actual PostgreSQL state and roll back BOTH databases if switched/partially switched
  if [[ "${DB_SWITCH_PHASE_ENTERED}" -eq 1 ]]; then
    if ! rollback_database "n8n_db" "${N8N_PREV_DB}" "${N8N_STAGE_DB}" "${HAD_LIVE_N8N_DB}" "${N8N_STAGE_CREATED}"; then
      echo "  [Rollback ERROR] Failed to revert PostgreSQL database 'n8n_db'!"
      rb_failed=1
    fi
    if ! rollback_database "chatwoot_production" "${CW_PREV_DB}" "${CW_STAGE_DB}" "${HAD_LIVE_CW_DB}" "${CW_STAGE_CREATED}"; then
      echo "  [Rollback ERROR] Failed to revert PostgreSQL database 'chatwoot_production'!"
      rb_failed=1
    fi
  fi

  if [[ "${rb_failed}" -eq 0 ]]; then
    echo "ROLLBACK STATUS: AUTOMATIC ROLLBACK SUCCEEDED — previous databases and volumes restored."
    echo "  All prior recovery databases (*_prev_*) and volume snapshots (${PRE_RESTORE_DIR}) were preserved."
  else
    echo "ROLLBACK STATUS: AUTOMATIC ROLLBACK INCOMPLETE — MANUAL RECOVERY REQUIRED!"
    echo "  Inspect PostgreSQL databases (*_prev_* / *_failed_${STAMP}) and volume snapshots in:"
    echo "    ${PRE_RESTORE_DIR}"
  fi
  echo "============================================================================"
  return "${rc}"
}
trap cleanup_and_rollback EXIT

echo "=== 0. Safety Guard — Ensuring all app containers (including WAHA) are STOPPED ==="
for c in amir-prod-chatwoot-web amir-prod-chatwoot-worker amir-prod-n8n amir-prod-n8n-runners amir-prod-waha-core amir-prod-redis amir-prod-caddy; do
  if docker ps --format '{{.Names}}' | grep -qx "${c}"; then
    echo "ERROR: Container '${c}' is currently RUNNING!"
    echo "Stop app containers first (WITHOUT -v): docker compose -f ${COMPOSE_FILE} --env-file ${ENV_FILE} --profile whatsapp stop"
    exit 1
  fi
done

echo "=== 1. Pre-Flight Validation of ALL Backup Checksums, Dumps, RDB & Archives ==="
if [[ ! -f "${BACKUP_DIR}/SHA256SUMS.txt" ]]; then
  echo "ERROR: SHA256SUMS.txt not found in ${BACKUP_DIR}. Refusing unverified restore."
  exit 1
fi
(cd "${BACKUP_DIR}" && sha256sum -c SHA256SUMS.txt)

for req in chatwoot_production.dump n8n_db.dump pg_globals.sql redis_dump.rdb n8n_data.tar.gz chatwoot_storage.tar.gz waha_sessions.tar.gz; do
  if [[ ! -f "${BACKUP_DIR}/${req}" ]]; then
    echo "ERROR: Missing required backup file: ${BACKUP_DIR}/${req}"
    exit 1
  fi
done

docker run --rm -v "${BACKUP_DIR}:/backup:ro" pgvector/pgvector:pg16 sh -eu -c '
  pg_restore --list /backup/chatwoot_production.dump | head -n 5 >/dev/null
  pg_restore --list /backup/n8n_db.dump | head -n 5 >/dev/null
'
docker run --rm -v "${BACKUP_DIR}:/backup:ro" redis:7.2-alpine redis-check-rdb /backup/redis_dump.rdb >/dev/null

for tgz in n8n_data.tar.gz chatwoot_storage.tar.gz waha_sessions.tar.gz; do
  tar -tzf "${BACKUP_DIR}/${tgz}" >/dev/null
done
for opt_tgz in caddy_data.tar.gz caddy_config.tar.gz certs_live.tar.gz; do
  if [[ -f "${BACKUP_DIR}/${opt_tgz}" ]]; then
    tar -tzf "${BACKUP_DIR}/${opt_tgz}" >/dev/null
  fi
done
echo "All backup artifacts passed pre-flight validation."

echo "=== 2. Staging & Verifying Redis RDB -> MP-AOF + Volume Extracts Separately ==="
mkdir -p "${STAGE_ROOT}/redis" "${STAGE_ROOT}/n8n_data" "${STAGE_ROOT}/chatwoot_storage" "${STAGE_ROOT}/waha_sessions"
chmod 700 "${STAGE_ROOT}" "${STAGE_ROOT}/redis" "${STAGE_ROOT}/n8n_data" "${STAGE_ROOT}/chatwoot_storage" "${STAGE_ROOT}/waha_sessions"

# 2a. Full 11-step isolated Redis RDB -> MP-AOF conversion & verification inside staging dir
cp "${BACKUP_DIR}/redis_dump.rdb" "${STAGE_ROOT}/redis/dump.rdb"
REDIS_STAGE_OUT="$(docker run --rm -v "${STAGE_ROOT}/redis:/data" redis:7.2-alpine sh -eu -c '
  # Step 1: Start Redis in RDB mode and verify startup
  redis-server --dir /data --dbfilename dump.rdb --appendonly no --save "" --daemonize yes >/dev/null 2>&1
  STARTED=0
  for i in $(seq 1 30); do
    if redis-cli ping 2>/dev/null | grep -q PONG; then STARTED=1; break; fi
    sleep 1
  done
  if [ "${STARTED}" -ne 1 ]; then echo "ERR_START_RDB" >&2; exit 11; fi

  # Step 2: Verify RDB loaded cleanly
  LOADING="$(redis-cli INFO persistence | awk -F: "/^loading:/ {gsub(/\r/,\"\",\$2); print \$2}")"
  if [ "${LOADING}" != "0" ]; then echo "ERR_RDB_STILL_LOADING" >&2; exit 12; fi
  LOADED="$(redis-cli DBSIZE | tr -d "\r")"

  # Step 3: Enable AOF and initiate BGREWRITEAOF
  redis-cli CONFIG SET appendonly yes >/dev/null
  redis-cli BGREWRITEAOF >/dev/null

  # Step 4 & 5: Wait for aof_rewrite_in_progress=0 and FAIL if timeout expires
  REWRITE_DONE=0
  for i in $(seq 1 60); do
    IN_PROG="$(redis-cli INFO persistence | awk -F: "/^aof_rewrite_in_progress:/ {gsub(/\r/,\"\",\$2); print \$2}")"
    if [ "${IN_PROG}" = "0" ]; then REWRITE_DONE=1; break; fi
    sleep 1
  done
  if [ "${REWRITE_DONE}" -ne 1 ]; then echo "ERR_AOF_REWRITE_TIMEOUT" >&2; exit 13; fi

  # Step 6: Verify aof_last_bgrewrite_status reports ok
  BG_STATUS="$(redis-cli INFO persistence | awk -F: "/^aof_last_bgrewrite_status:/ {gsub(/\r/,\"\",\$2); print \$2}")"
  if [ "${BG_STATUS}" != "ok" ]; then echo "ERR_AOF_BGREWRITE_STATUS=${BG_STATUS}" >&2; exit 14; fi

  # Step 7: Shut Redis down cleanly
  redis-cli SHUTDOWN NOSAVE
  for i in $(seq 1 15); do
    if ! redis-cli ping >/dev/null 2>&1; then break; fi
    sleep 1
  done

  # Step 8: Remove original RDB from staging dir
  rm -f /data/dump.rdb

  # Step 9: Restart in AOF-only mode and verify startup
  redis-server --dir /data --appendonly yes --save "" --daemonize yes >/dev/null 2>&1
  AOF_STARTED=0
  for i in $(seq 1 30); do
    if redis-cli ping 2>/dev/null | grep -q PONG; then AOF_STARTED=1; break; fi
    sleep 1
  done
  if [ "${AOF_STARTED}" -ne 1 ]; then echo "ERR_START_AOF" >&2; exit 15; fi

  # Step 10: Verify AOF loaded successfully
  AOF_EN="$(redis-cli INFO persistence | awk -F: "/^aof_enabled:/ {gsub(/\r/,\"\",\$2); print \$2}")"
  AOF_LOADING="$(redis-cli INFO persistence | awk -F: "/^loading:/ {gsub(/\r/,\"\",\$2); print \$2}")"
  AOF_WRITE_ST="$(redis-cli INFO persistence | awk -F: "/^aof_last_write_status:/ {gsub(/\r/,\"\",\$2); print \$2}")"
  if [ "${AOF_EN}" != "1" ] || [ "${AOF_LOADING}" != "0" ] || [ "${AOF_WRITE_ST}" != "ok" ]; then
    echo "ERR_AOF_VERIFY en=${AOF_EN} loading=${AOF_LOADING} write=${AOF_WRITE_ST}" >&2
    exit 16
  fi
  RELOADED="$(redis-cli DBSIZE | tr -d "\r")"
  redis-cli SHUTDOWN SAVE
  echo "${LOADED}:${RELOADED}"
')"

REDIS_STAGE_LINE="$(printf '%s\n' "${REDIS_STAGE_OUT}" | tail -n 1 | tr -d '\r')"
RDB_KEYS="${REDIS_STAGE_LINE%%:*}"
AOF_KEYS="${REDIS_STAGE_LINE##*:}"
echo "Staged Redis RDB -> MP-AOF verified: RDB=${RDB_KEYS} keys -> AOF-only=${AOF_KEYS} keys."
if ! [[ "${RDB_KEYS}" =~ ^[0-9]+$ && "${AOF_KEYS}" =~ ^[0-9]+$ ]]; then
  echo "ERROR: Invalid Redis DBSIZE output ('${REDIS_STAGE_OUT}')."
  exit 1
fi
if (( RDB_KEYS > 0 && AOF_KEYS == 0 )); then
  echo "ERROR: Staged Redis AOF-only boot restored 0 of ${RDB_KEYS} keys. Aborting BEFORE touching live state!"
  exit 1
fi
if (( AOF_KEYS > RDB_KEYS )); then
  echo "ERROR: Unexpected key count increase during isolated Redis staging (${RDB_KEYS} -> ${AOF_KEYS})."
  exit 1
fi
REDIS_MISSING=$(( RDB_KEYS - AOF_KEYS ))
if (( RDB_KEYS > 0 && REDIS_MISSING > 5 && (REDIS_MISSING * 100 / RDB_KEYS) > 5 )); then
  echo "ERROR: Unexpected Redis key loss during MP-AOF staging (${REDIS_MISSING}/${RDB_KEYS} keys lost)."
  exit 1
fi

# 2b. Stage n8n, Chatwoot storage, and WAHA session tarballs separately & verify extracted contents
tar xzf "${BACKUP_DIR}/n8n_data.tar.gz" -C "${STAGE_ROOT}/n8n_data"
tar xzf "${BACKUP_DIR}/chatwoot_storage.tar.gz" -C "${STAGE_ROOT}/chatwoot_storage"
tar xzf "${BACKUP_DIR}/waha_sessions.tar.gz" -C "${STAGE_ROOT}/waha_sessions"

if [[ ! -f "${STAGE_ROOT}/n8n_data/config" ]]; then
  echo "ERROR: Staged n8n_data is missing expected 'config' file."
  exit 1
fi
if ! find "${STAGE_ROOT}/waha_sessions" -type f -name '*.db' | grep -q .; then
  echo "ERROR: Staged waha_sessions contains no GOWS SQLite session database (*.db)."
  exit 1
fi

if [[ -f "${BACKUP_DIR}/caddy_data.tar.gz" ]]; then
  mkdir -p "${STAGE_ROOT}/caddy_data" && chmod 700 "${STAGE_ROOT}/caddy_data"
  tar xzf "${BACKUP_DIR}/caddy_data.tar.gz" -C "${STAGE_ROOT}/caddy_data"
fi
if [[ -f "${BACKUP_DIR}/caddy_config.tar.gz" ]]; then
  mkdir -p "${STAGE_ROOT}/caddy_config" && chmod 700 "${STAGE_ROOT}/caddy_config"
  tar xzf "${BACKUP_DIR}/caddy_config.tar.gz" -C "${STAGE_ROOT}/caddy_config"
fi
echo "Staged Redis, n8n_data, chatwoot_storage, and waha_sessions verified cleanly."

echo "=== 3. Starting ONLY PostgreSQL, Handling pg_globals.sql & Staging DB Restores ==="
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

# Deliberate pg_globals.sql handling: fail loudly if any required custom role cannot be created
CUSTOM_ROLES="$(grep -E '^CREATE ROLE ' "${BACKUP_DIR}/pg_globals.sql" | awk '{print $3}' | tr -d ';"' | grep -vxF "postgres" | grep -vxF "${PG_USER}" || true)"
if [[ -n "${CUSTOM_ROLES}" ]]; then
  echo "Applying custom roles from pg_globals.sql: ${CUSTOM_ROLES}"
  for role in ${CUSTOM_ROLES}; do
    EXISTS="$(docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='${role}';")"
    if [[ "${EXISTS}" != "1" ]]; then
      ROLE_LINE="$(grep -E "^CREATE ROLE \"?${role}\"?[ ;]" "${BACKUP_DIR}/pg_globals.sql" | head -n 1)"
      docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c "${ROLE_LINE}"
    fi
    ALTER_LINE="$(grep -E "^ALTER ROLE \"?${role}\"? " "${BACKUP_DIR}/pg_globals.sql" | head -n 1 || true)"
    if [[ -n "${ALTER_LINE}" ]]; then
      docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c "${ALTER_LINE}"
    fi
  done
fi

# Safety check: verify neither generated unique staging database already exists before creating either
CW_STAGE_PREEXIST="$(pg_db_count "${CW_STAGE_DB}")"
N8N_STAGE_PREEXIST="$(pg_db_count "${N8N_STAGE_DB}")"
if [[ "${CW_STAGE_PREEXIST}" != "0" || "${N8N_STAGE_PREEXIST}" != "0" ]]; then
  echo "ERROR: Generated staging database already exists (${CW_STAGE_DB}=${CW_STAGE_PREEXIST}, ${N8N_STAGE_DB}=${N8N_STAGE_PREEXIST})."
  echo "Aborting safely without deleting or modifying any existing database."
  exit 1
fi

# Stage Chatwoot DB (unique per-execution staging DB; never drops pre-existing DBs)
docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${CW_STAGE_DB}\" OWNER \"${PG_USER}\";"
CW_STAGE_CREATED=1
docker exec amir-prod-postgres psql -U "${PG_USER}" -d "${CW_STAGE_DB}" -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_stat_statements; CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS pgcrypto;"
docker exec -i amir-prod-postgres pg_restore \
  -U "${PG_USER}" -d "${CW_STAGE_DB}" --no-owner --no-privileges --exit-on-error \
  < "${BACKUP_DIR}/chatwoot_production.dump"

CW_ACCOUNTS="$(docker exec amir-prod-postgres psql -U "${PG_USER}" -d "${CW_STAGE_DB}" -tAc "SELECT count(*) FROM accounts;")"
CW_INBOXES="$(docker exec amir-prod-postgres psql -U "${PG_USER}" -d "${CW_STAGE_DB}" -tAc "SELECT count(*) FROM inboxes;")"
CW_EXTS="$(docker exec amir-prod-postgres psql -U "${PG_USER}" -d "${CW_STAGE_DB}" -tAc "SELECT count(*) FROM pg_extension WHERE extname IN ('vector','pg_stat_statements','pg_trgm','pgcrypto');")"
if [[ "${CW_ACCOUNTS}" -lt 1 || "${CW_INBOXES}" -lt 1 || "${CW_EXTS}" -lt 4 ]]; then
  echo "ERROR: Staging ${CW_STAGE_DB} failed validation (accounts=${CW_ACCOUNTS}, inboxes=${CW_INBOXES}, exts=${CW_EXTS}/4)."
  exit 1
fi

# Stage n8n DB (unique per-execution staging DB; never drops pre-existing DBs)
docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${N8N_STAGE_DB}\" OWNER \"${PG_USER}\";"
N8N_STAGE_CREATED=1
docker exec -i amir-prod-postgres pg_restore \
  -U "${PG_USER}" -d "${N8N_STAGE_DB}" --no-owner --no-privileges --exit-on-error \
  < "${BACKUP_DIR}/n8n_db.dump"

docker exec amir-prod-postgres psql -U "${PG_USER}" -d "${N8N_STAGE_DB}" -v ON_ERROR_STOP=1 <<'SQL'
CREATE SCHEMA IF NOT EXISTS amir_runtime;
CREATE TABLE IF NOT EXISTS amir_runtime.waha_message_dedup (
  message_id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_waha_message_dedup_created_at
  ON amir_runtime.waha_message_dedup (created_at);
SQL

N8N_WFS="$(docker exec amir-prod-postgres psql -U "${PG_USER}" -d "${N8N_STAGE_DB}" -tAc "SELECT count(*) FROM workflow_entity;")"
N8N_DEDUP="$(docker exec amir-prod-postgres psql -U "${PG_USER}" -d "${N8N_STAGE_DB}" -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='amir_runtime' AND table_name='waha_message_dedup';")"
if [[ "${N8N_WFS}" -lt 1 || "${N8N_DEDUP}" -ne 1 ]]; then
  echo "ERROR: Staging ${N8N_STAGE_DB} failed validation (workflows=${N8N_WFS}, waha_dedup_table=${N8N_DEDUP})."
  exit 1
fi
echo "Staging PostgreSQL DBs validated (${CW_STAGE_DB}: accounts=${CW_ACCOUNTS}, inboxes=${CW_INBOXES}, exts=${CW_EXTS}/4; ${N8N_STAGE_DB}: workflows=${N8N_WFS}, waha_dedup=1)."

echo "=== 4. Snapshotting & Validating ALL Existing Live Volumes Before Any Replacement ==="
mkdir -p "${PRE_RESTORE_DIR}"
chmod 700 "${PRE_RESTORE_DIR}"

TARGET_VOLUMES=(amir_prod_redis_data amir_prod_n8n_data amir_prod_chatwoot_storage amir_prod_waha_sessions)
[[ -d "${STAGE_ROOT}/caddy_data" ]] && TARGET_VOLUMES+=(amir_prod_caddy_data)
[[ -d "${STAGE_ROOT}/caddy_config" ]] && TARGET_VOLUMES+=(amir_prod_caddy_config)

SNAPSHOT_COUNT=0
for vol in "${TARGET_VOLUMES[@]}"; do
  if docker volume inspect "${vol}" >/dev/null 2>&1; then
    entry_count="$(docker run --rm -v "${vol}:/data:ro" alpine:3.20 sh -c 'ls -A /data | wc -l')"
    if [[ "${entry_count}" -gt 0 ]]; then
      echo "Snapshotting existing volume '${vol}' -> ${PRE_RESTORE_DIR}/${vol}.tar.gz"
      docker run --rm -v "${vol}:/data:ro" -v "${PRE_RESTORE_DIR}:/pre" alpine:3.20 tar czf "/pre/${vol}.tar.gz" -C /data .
      tar -tzf "${PRE_RESTORE_DIR}/${vol}.tar.gz" >/dev/null
      VOLUME_HAD_SNAPSHOT["${vol}"]=1
      SNAPSHOT_COUNT=$((SNAPSHOT_COUNT + 1))
    else
      VOLUME_HAD_SNAPSHOT["${vol}"]=0
    fi
  else
    docker volume create "${vol}" >/dev/null
    VOLUME_HAD_SNAPSHOT["${vol}"]=0
  fi
done
if (( SNAPSHOT_COUNT > 0 )); then
  (cd "${PRE_RESTORE_DIR}" && sha256sum *.tar.gz > SHA256SUMS.txt && sha256sum -c SHA256SUMS.txt >/dev/null)
  echo "Verified ${SNAPSHOT_COUNT} pre-restore volume snapshot(s) in ${PRE_RESTORE_DIR}."
fi

echo "=== 5. Switching Databases (Atomic Rename, Unique Timestamped Recovery Copy) & Committing Volumes ==="
# Safety check: NEVER delete or overwrite any existing recovery database (*_prev*)
CW_PREV_PREEXIST="$(pg_db_count "${CW_PREV_DB}")"
N8N_PREV_PREEXIST="$(pg_db_count "${N8N_PREV_DB}")"
if [[ "${CW_PREV_PREEXIST}" != "0" || "${N8N_PREV_PREEXIST}" != "0" ]]; then
  echo "ERROR: Target recovery database name (${CW_PREV_DB}=${CW_PREV_PREEXIST}, ${N8N_PREV_DB}=${N8N_PREV_PREEXIST}) already exists! Stopping safely without modifying live data."
  exit 1
fi

HAD_LIVE_CW_DB="$(pg_db_count "chatwoot_production")"
HAD_LIVE_N8N_DB="$(pg_db_count "n8n_db")"

swap_database() {
  local db="$1"
  local prev_db="$2"
  local stage_db="$3"
  local had_live="$4"
  docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 \
    -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${db}', '${stage_db}') AND pid <> pg_backend_pid();" >/dev/null
  if [[ "${had_live}" -eq 1 ]]; then
    docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 \
      -c "ALTER DATABASE \"${db}\" RENAME TO \"${prev_db}\";" >/dev/null
  fi
  docker exec amir-prod-postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 \
    -c "ALTER DATABASE \"${stage_db}\" RENAME TO \"${db}\";" >/dev/null
}

# Mark switch phase entered BEFORE the very first rename so rollback inspects pg_database even on mid-swap failure
DB_SWITCH_PHASE_ENTERED=1
swap_database "chatwoot_production" "${CW_PREV_DB}" "${CW_STAGE_DB}" "${HAD_LIVE_CW_DB}"
swap_database "n8n_db" "${N8N_PREV_DB}" "${N8N_STAGE_DB}" "${HAD_LIVE_N8N_DB}"

commit_volume_from_stage() {
  local vol="$1"
  local stage_dir="$2"
  REPLACED_VOLUMES+=("${vol}")
  docker run --rm -v "${vol}:/data" -v "${stage_dir}:/stage:ro" alpine:3.20 \
    sh -eu -c 'find /data -mindepth 1 -delete && cp -a /stage/. /data/'
}

commit_volume_from_stage "amir_prod_redis_data" "${STAGE_ROOT}/redis"
commit_volume_from_stage "amir_prod_n8n_data" "${STAGE_ROOT}/n8n_data"
commit_volume_from_stage "amir_prod_chatwoot_storage" "${STAGE_ROOT}/chatwoot_storage"
commit_volume_from_stage "amir_prod_waha_sessions" "${STAGE_ROOT}/waha_sessions"
[[ -d "${STAGE_ROOT}/caddy_data" ]] && commit_volume_from_stage "amir_prod_caddy_data" "${STAGE_ROOT}/caddy_data"
[[ -d "${STAGE_ROOT}/caddy_config" ]] && commit_volume_from_stage "amir_prod_caddy_config" "${STAGE_ROOT}/caddy_config"

if [[ -f "${BACKUP_DIR}/certs_live.tar.gz" ]]; then
  mkdir -p /opt/amir-certs/live
  tar xzf "${BACKUP_DIR}/certs_live.tar.gz" -C /opt/amir-certs/live
  chmod 644 /opt/amir-certs/live/fullchain.pem 2>/dev/null || true
  chmod 600 /opt/amir-certs/live/privkey.pem 2>/dev/null || true
fi

echo "=== 6. Post-Switch Verification (Failure Here Triggers Automatic Rollback!) ==="
POST_CW="$(docker exec amir-prod-postgres psql -U "${PG_USER}" -d chatwoot_production -tAc "SELECT count(*) FROM accounts;")"
POST_N8N="$(docker exec amir-prod-postgres psql -U "${PG_USER}" -d n8n_db -tAc "SELECT count(*) FROM workflow_entity;")"
POST_DEDUP="$(docker exec amir-prod-postgres psql -U "${PG_USER}" -d n8n_db -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='amir_runtime' AND table_name='waha_message_dedup';")"
[[ "${POST_CW}" -ge 1 && "${POST_N8N}" -ge 1 && "${POST_DEDUP}" -eq 1 ]]

docker run --rm -v amir_prod_redis_data:/data:ro alpine:3.20 sh -eu -c 'test -d /data/appendonlydir && ls /data/appendonlydir/*.aof.manifest >/dev/null'
docker run --rm -v amir_prod_n8n_data:/data:ro alpine:3.20 sh -eu -c 'test -f /data/config'
docker run --rm -v amir_prod_waha_sessions:/data:ro alpine:3.20 sh -eu -c 'find /data -type f -name "*.db" | grep -q .'

# Mark committed ONLY after every post-switch verification check passed
RESTORE_COMMITTED=1
remove_stage_root

echo "Verified live databases:"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d chatwoot_production -c "SELECT (SELECT count(*) FROM accounts) AS accounts, (SELECT count(*) FROM inboxes) AS inboxes, (SELECT count(*) FROM conversations) AS conversations, (SELECT count(*) FROM messages) AS messages, (SELECT count(*) FROM webhooks) AS webhooks;"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d n8n_db -c "SELECT id, name, active FROM workflow_entity ORDER BY id;"
docker exec amir-prod-postgres psql -U "${PG_USER}" -d n8n_db -c "SELECT id, name, type FROM credentials_entity ORDER BY id;"

echo ""
echo "============================================================================"
echo "RESTORE COMPLETED & POST-SWITCH VERIFIED (WAHA IS STILL STOPPED):"
echo "  Previous DBs preserved (unique names): ${CW_PREV_DB}, ${N8N_PREV_DB}"
echo "  Pre-restore volume snapshots:          ${PRE_RESTORE_DIR}"
echo ""
echo "NEXT STEPS (IN EXACT ORDER):"
echo "1. Start AWS core services WITHOUT WAHA:"
echo "     cd ${PROD_DIR}"
echo "     docker compose -f docker-compose.aws.yml --env-file .env.aws up -d"
echo "2. Verify Chatwoot HTTPS and n8n 2.50.9:"
echo "     ./scripts/04-ec2-healthcheck.sh"
echo "3. ONLY AFTER explicit handoff approval, stop ONLY local Windows WAHA:"
echo '     docker compose -f "D:\5th Semester\Web Technologies\AMR Fast Food\infra\local-stack\docker-compose.yml" --env-file "D:\5th Semester\Web Technologies\AMR Fast Food\infra\local-stack\.env.docker" stop waha'
echo "4. Start AWS WAHA with confirmation:"
echo "     ./scripts/03b-ec2-start-waha.sh"
echo "============================================================================"
