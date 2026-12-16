#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Guarded AWS EC2 WAHA Startup Script (Section 8 / C5)
# =============================================================================
# WAHA is gated behind Docker Compose profile "whatsapp" so normal `docker compose up -d`
# NEVER starts WAHA accidentally while local Windows WAHA is still connected.
#
# This script requires explicit interactive confirmation that ONLY local Windows WAHA
# (`waha` service / `amir-waha-core`) has been stopped before starting EC2 WAHA.
# =============================================================================
set -euo pipefail

PROD_DIR="/opt/amir-fast-food/infra/aws-prod"
COMPOSE_FILE="${PROD_DIR}/docker-compose.aws.yml"
ENV_FILE="${PROD_DIR}/.env.aws"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: Missing ${ENV_FILE}"
  exit 1
fi

if [[ ! -t 0 ]]; then
  echo "ERROR: Interactive terminal required to confirm local Windows WAHA is stopped."
  exit 1
fi

echo "=== Pre-check: Verifying core EC2 services (postgres, n8n) are healthy ==="
for svc in amir-prod-postgres amir-prod-n8n; do
  STATUS="$(docker inspect --format='{{.State.Health.Status}}' "${svc}" 2>/dev/null || echo 'missing')"
  if [[ "${STATUS}" != "healthy" ]]; then
    echo "ERROR: ${svc} is not healthy (status=${STATUS}). Start core services first:"
    echo "  cd ${PROD_DIR} && docker compose -f docker-compose.aws.yml --env-file .env.aws up -d"
    exit 1
  fi
done

echo ""
echo "============================================================================"
echo "WHATSAPP SESSION SAFETY CHECK"
echo "Never run local Windows amir-waha-core and AWS EC2 amir-prod-waha-core at"
echo "the same time on the same WhatsApp pairing — WhatsApp may log out the session."
echo ""
echo "Before continuing, stop ONLY the local Windows WAHA service (keep other local"
echo "services intact; NEVER use -v):"
echo '  docker compose -f "D:\5th Semester\Web Technologies\AMR Fast Food\infra\local-stack\docker-compose.yml" --env-file "D:\5th Semester\Web Technologies\AMR Fast Food\infra\local-stack\.env.docker" stop waha'
echo "============================================================================"
read -r -p "Type LOCAL_WAHA_STOPPED to confirm local Windows WAHA is stopped: " CONFIRM

if [[ "${CONFIRM}" != "LOCAL_WAHA_STOPPED" ]]; then
  echo "Aborted. AWS EC2 WAHA was NOT started."
  exit 1
fi

echo "=== Starting AWS EC2 WAHA via profile 'whatsapp' ==="
cd "${PROD_DIR}"
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" --profile whatsapp up -d waha

echo "Waiting for amir-prod-waha-core /ping..."
WAHA_UP=0
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3008/ping >/dev/null 2>&1; then
    WAHA_UP=1
    break
  fi
  sleep 2
done
if [[ "${WAHA_UP}" -ne 1 ]]; then
  echo "ERROR: WAHA did not respond on http://127.0.0.1:3008/ping in time. Check: docker logs amir-prod-waha-core"
  exit 1
fi

WAHA_KEY="$(grep -E '^WAHA_API_KEY=' "${ENV_FILE}" | head -n 1 | cut -d= -f2- | tr -d '\r')"
if [[ -z "${WAHA_KEY}" || "${WAHA_KEY}" == COPY_* ]]; then
  echo "ERROR: WAHA_API_KEY is not configured in ${ENV_FILE}; cannot verify default session."
  exit 1
fi

echo "Verifying WAHA 'default' session reaches status=WORKING and engine=GOWS (waiting up to 60s)..."
SESSION_OK=0
LAST_STATUS="unreachable"
LAST_ENGINE="unknown"
LAST_SUMMARY=""

for i in $(seq 1 30); do
  SESS_JSON="$(curl -fsS --max-time 10 -H "X-Api-Key: ${WAHA_KEY}" http://127.0.0.1:3008/api/sessions/default 2>/dev/null || true)"
  if [[ -n "${SESS_JSON}" ]] && echo "${SESS_JSON}" | jq -e . >/dev/null 2>&1; then
    LAST_STATUS="$(echo "${SESS_JSON}" | jq -r '.status // "unknown"')"
    LAST_ENGINE="$(echo "${SESS_JSON}" | jq -r '.engine.engine // "unknown"')"
    LAST_SUMMARY="$(echo "${SESS_JSON}" | jq -c '{name, status, engine: .engine.engine, webhooks: (.config.webhooks | length)}')"
    if [[ "${LAST_STATUS}" == "WORKING" && "${LAST_ENGINE}" == "GOWS" ]]; then
      SESSION_OK=1
      break
    fi
    # Stop polling early if session clearly failed or requires QR re-scan
    if [[ "${LAST_STATUS}" == "FAILED" || "${LAST_STATUS}" == "SCAN_QR_CODE" || "${LAST_STATUS}" == "STOPPED" ]]; then
      break
    fi
  fi
  sleep 2
done

if [[ "${SESSION_OK}" -ne 1 ]]; then
  echo "ERROR: AWS WAHA 'default' session verification FAILED!"
  echo "  Required: status=WORKING and engine=GOWS"
  echo "  Observed: status=${LAST_STATUS}, engine=${LAST_ENGINE}"
  if [[ -n "${LAST_SUMMARY}" ]]; then
    echo "  Payload:  ${LAST_SUMMARY}"
  fi
  echo "Inspect logs with: docker logs --tail 80 amir-prod-waha-core"
  exit 1
fi

echo "WAHA default session verified: ${LAST_SUMMARY}"
echo "DONE: AWS EC2 WAHA started and verified (status=WORKING, engine=GOWS)."
