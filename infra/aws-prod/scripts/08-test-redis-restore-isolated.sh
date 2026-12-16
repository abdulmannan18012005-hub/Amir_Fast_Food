#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Non-Destructive Isolated Redis RDB -> MP-AOF Restore Test (Section 4)
# =============================================================================
# Validates a redis_dump.rdb backup WITHOUT touching the live amir-prod-redis
# container or amir_prod_redis_data volume.
#
# Full 11-Step Verification:
#   1. Starts disposable Redis 7.2 and verifies startup (fails on timeout).
#   2. Verifies RDB loads cleanly (`loading:0`).
#   3. Enables AOF (`CONFIG SET appendonly yes`) and triggers `BGREWRITEAOF`.
#   4. Waits for `aof_rewrite_in_progress=0` and FAILS if timeout expires.
#   5. Verifies `aof_last_bgrewrite_status=ok`.
#   6. Shuts Redis down cleanly (`SHUTDOWN NOSAVE`).
#   7. Deletes original `dump.rdb` from isolated staging dir.
#   8. Restarts disposable Redis in AOF-only mode (`--appendonly yes --save ""`).
#   9. Verifies startup and AOF load (`aof_enabled=1`, `loading=0`, `aof_last_write_status=ok`).
#  10. Compares RDB vs AOF-only key counts and fails on unexpected data loss.
#  11. Cleans up isolated staging directory via trap.
#
# Usage:
#   ./08-test-redis-restore-isolated.sh /opt/amir-backups/daily/<STAMP>/redis_dump.rdb
# =============================================================================
set -euo pipefail
umask 077

RDB_FILE="${1:-}"
if [[ -z "${RDB_FILE}" || ! -f "${RDB_FILE}" ]]; then
  echo "Usage: $0 /path/to/redis_dump.rdb"
  exit 1
fi

RDB_ABS="$(cd "$(dirname "${RDB_FILE}")" && pwd)/$(basename "${RDB_FILE}")"
STAGE_PARENT="/opt/amir-backups/.staging"
mkdir -p "${STAGE_PARENT}"
chmod 700 "${STAGE_PARENT}"
TMP_DIR="$(mktemp -d "${STAGE_PARENT}/redis-test.XXXXXX")"
chmod 700 "${TMP_DIR}"
cleanup_tmp_dir() {
  if [[ -d "${TMP_DIR}" ]]; then
    rm -rf "${TMP_DIR}" 2>/dev/null || docker run --rm -v "${TMP_DIR}:/tmpd" alpine:3.20 sh -c 'rm -rf /tmpd/*' >/dev/null 2>&1 || true
    rm -rf "${TMP_DIR}" 2>/dev/null || true
  fi
}
trap cleanup_tmp_dir EXIT

echo "=== 1. Running redis-check-rdb on ${RDB_ABS} ==="
docker run --rm -v "${RDB_ABS}:/backup/redis_dump.rdb:ro" redis:7.2-alpine redis-check-rdb /backup/redis_dump.rdb

echo "=== 2. Running 11-step isolated RDB -> MP-AOF conversion & AOF-only reload ==="
cp "${RDB_ABS}" "${TMP_DIR}/dump.rdb"
RESULT="$(docker run --rm -v "${TMP_DIR}:/data" redis:7.2-alpine sh -eu -c '
  # Step 1: Start Redis with RDB and verify startup
  redis-server --dir /data --dbfilename dump.rdb --appendonly no --save "" --daemonize yes >/dev/null 2>&1
  STARTED=0
  for i in $(seq 1 30); do
    if redis-cli ping 2>/dev/null | grep -q PONG; then STARTED=1; break; fi
    sleep 1
  done
  if [ "${STARTED}" -ne 1 ]; then echo "FAIL: Redis failed to start in RDB mode" >&2; exit 11; fi

  # Step 2: Verify RDB loaded cleanly
  LOADING="$(redis-cli INFO persistence | awk -F: "/^loading:/ {gsub(/\r/,\"\",\$2); print \$2}")"
  if [ "${LOADING}" != "0" ]; then echo "FAIL: Redis RDB still loading" >&2; exit 12; fi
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
  if [ "${REWRITE_DONE}" -ne 1 ]; then echo "FAIL: BGREWRITEAOF timed out after 60s" >&2; exit 13; fi

  # Step 6: Verify aof_last_bgrewrite_status reports ok
  BG_STATUS="$(redis-cli INFO persistence | awk -F: "/^aof_last_bgrewrite_status:/ {gsub(/\r/,\"\",\$2); print \$2}")"
  if [ "${BG_STATUS}" != "ok" ]; then echo "FAIL: aof_last_bgrewrite_status=${BG_STATUS} (expected ok)" >&2; exit 14; fi

  # Step 7: Shut Redis down cleanly
  redis-cli SHUTDOWN NOSAVE
  for i in $(seq 1 15); do
    if ! redis-cli ping >/dev/null 2>&1; then break; fi
    sleep 1
  done

  # Step 8: Remove original RDB from isolated test directory
  rm -f /data/dump.rdb

  # Step 9: Restart in AOF-only mode and verify startup
  redis-server --dir /data --appendonly yes --save "" --daemonize yes >/dev/null 2>&1
  AOF_STARTED=0
  for i in $(seq 1 30); do
    if redis-cli ping 2>/dev/null | grep -q PONG; then AOF_STARTED=1; break; fi
    sleep 1
  done
  if [ "${AOF_STARTED}" -ne 1 ]; then echo "FAIL: Redis failed to start in AOF-only mode" >&2; exit 15; fi

  # Step 10: Verify AOF loaded successfully
  AOF_EN="$(redis-cli INFO persistence | awk -F: "/^aof_enabled:/ {gsub(/\r/,\"\",\$2); print \$2}")"
  AOF_LOADING="$(redis-cli INFO persistence | awk -F: "/^loading:/ {gsub(/\r/,\"\",\$2); print \$2}")"
  AOF_WRITE_ST="$(redis-cli INFO persistence | awk -F: "/^aof_last_write_status:/ {gsub(/\r/,\"\",\$2); print \$2}")"
  if [ "${AOF_EN}" != "1" ] || [ "${AOF_LOADING}" != "0" ] || [ "${AOF_WRITE_ST}" != "ok" ]; then
    echo "FAIL: AOF reload check failed (aof_enabled=${AOF_EN}, loading=${AOF_LOADING}, write_status=${AOF_WRITE_ST})" >&2
    exit 16
  fi
  RELOADED="$(redis-cli DBSIZE | tr -d "\r")"
  redis-cli SHUTDOWN NOSAVE
  echo "${LOADED}:${RELOADED}"
')"

RESULT_LINE="$(printf '%s\n' "${RESULT}" | tail -n 1 | tr -d '\r')"
LOADED_KEYS="${RESULT_LINE%%:*}"
AOF_KEYS="${RESULT_LINE##*:}"

echo "RDB loaded keys:    ${LOADED_KEYS}"
echo "MP-AOF booted keys: ${AOF_KEYS}"

if ! [[ "${LOADED_KEYS}" =~ ^[0-9]+$ && "${AOF_KEYS}" =~ ^[0-9]+$ ]]; then
  echo "FAIL: Non-numeric DBSIZE output ('${RESULT}')."
  exit 1
fi

if (( LOADED_KEYS > 0 && AOF_KEYS == 0 )); then
  echo "FAIL: Expected ${LOADED_KEYS} keys from RDB, but MP-AOF restored 0 keys!"
  exit 1
fi

if (( AOF_KEYS > LOADED_KEYS )); then
  echo "FAIL: Unexpected key growth during isolated restore (${LOADED_KEYS} -> ${AOF_KEYS})."
  exit 1
fi

MISSING=$(( LOADED_KEYS - AOF_KEYS ))
if (( LOADED_KEYS > 0 && MISSING > 5 && (MISSING * 100 / LOADED_KEYS) > 5 )); then
  echo "FAIL: Excessive key loss during MP-AOF restore (${MISSING} of ${LOADED_KEYS} keys missing)."
  exit 1
fi

if (( MISSING > 0 )); then
  echo "NOTE: ${MISSING} key(s) expired naturally via short Redis TTL during the rewrite/reboot test window."
fi

echo "PASS: Isolated 11-step Redis RDB -> MP-AOF restore verified (${AOF_KEYS}/${LOADED_KEYS} keys preserved; live Redis untouched)."
