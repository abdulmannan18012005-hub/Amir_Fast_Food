#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Non-Destructive Isolated Redis RDB -> MP-AOF Restore Test
# =============================================================================
# Validates a redis_dump.rdb backup WITHOUT touching the live amir-prod-redis
# container or amir_prod_redis_data volume!
#
# Steps performed inside a disposable temp directory:
#   1. Runs redis-check-rdb on redis_dump.rdb.
#   2. Boots a disposable Redis 7.2 container with --appendonly no to load dump.rdb.
#   3. Converts loaded keys into Redis 7.2 Multi-Part AOF via CONFIG SET appendonly yes + BGREWRITEAOF.
#   4. Reboots a second disposable Redis 7.2 container with --appendonly yes ONLY (deletes dump.rdb first)
#      and verifies DBSIZE matches 100%, proving MP-AOF reload works cleanly.
#   5. Deletes the disposable temp directory.
#
# Usage:
#   ./08-test-redis-restore-isolated.sh /opt/amir-backups/daily/<STAMP>/redis_dump.rdb
# =============================================================================
set -euo pipefail

RDB_FILE="${1:-}"
if [[ -z "${RDB_FILE}" || ! -f "${RDB_FILE}" ]]; then
  echo "Usage: $0 /path/to/redis_dump.rdb"
  exit 1
fi

RDB_ABS="$(cd "$(dirname "${RDB_FILE}")" && pwd)/$(basename "${RDB_FILE}")"
TMP_DIR="$(mktemp -d /tmp/amir-redis-restore-test.XXXXXX)"
trap 'rm -rf "${TMP_DIR}"' EXIT

echo "=== 1. Running redis-check-rdb on ${RDB_ABS} ==="
docker run --rm -v "${RDB_ABS}:/backup/redis_dump.rdb:ro" redis:7.2-alpine redis-check-rdb /backup/redis_dump.rdb

echo "=== 2. Loading RDB & converting to Redis 7.2 MP-AOF inside isolated temp dir ==="
cp "${RDB_ABS}" "${TMP_DIR}/dump.rdb"
LOADED_KEYS="$(docker run --rm -v "${TMP_DIR}:/data" redis:7.2-alpine sh -eu -c '
  redis-server --dir /data --dbfilename dump.rdb --appendonly no --save "" --daemonize yes
  for i in $(seq 1 30); do
    if redis-cli ping 2>/dev/null | grep -q PONG; then break; fi
    sleep 1
  done
  KEYS="$(redis-cli DBSIZE | tr -d "\r")"
  redis-cli CONFIG SET appendonly yes >/dev/null
  redis-cli BGREWRITEAOF >/dev/null
  for i in $(seq 1 60); do
    IN_PROG="$(redis-cli INFO persistence | awk -F: "/^aof_rewrite_in_progress:/ {gsub(/\r/,\"\",\$2); print \$2}")"
    if [ "${IN_PROG}" = "0" ]; then break; fi
    sleep 1
  done
  redis-cli SHUTDOWN NOSAVE
  echo "${KEYS}"
')"

echo "=== 3. Deleting dump.rdb & verifying clean MP-AOF-only boot (--appendonly yes) ==="
rm -f "${TMP_DIR}/dump.rdb"
AOF_KEYS="$(docker run --rm -v "${TMP_DIR}:/data" redis:7.2-alpine sh -eu -c '
  redis-server --dir /data --appendonly yes --save "" --daemonize yes
  for i in $(seq 1 30); do
    if redis-cli ping 2>/dev/null | grep -q PONG; then break; fi
    sleep 1
  done
  KEYS="$(redis-cli DBSIZE | tr -d "\r")"
  redis-cli SHUTDOWN NOSAVE
  echo "${KEYS}"
')"

echo "RDB loaded keys:    ${LOADED_KEYS}"
echo "MP-AOF booted keys: ${AOF_KEYS}"

if [[ "${LOADED_KEYS}" != "${AOF_KEYS}" ]]; then
  echo "FAIL: Key count mismatch between RDB (${LOADED_KEYS}) and MP-AOF (${AOF_KEYS})!"
  exit 1
fi

echo "PASS: Isolated Redis RDB -> MP-AOF restore verified (${AOF_KEYS} keys preserved, zero impact on live Redis)."
