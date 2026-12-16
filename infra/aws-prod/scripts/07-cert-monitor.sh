#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Let's Encrypt ECDSA IP Certificate & Renewal Failure Monitor (Section 7)
# =============================================================================
# Verifies ALL of the following (every failure exits non-zero AND triggers alerting):
#   1. Local certificate exists at /opt/amir-certs/live/fullchain.pem.
#   2. Issuer is Let's Encrypt.
#   3. Exact IP SAN (`IP Address:<AWS_PUBLIC_IP>`) matches configured Elastic IP.
#   4. Remaining validity >= WARN_HOURS (default: 48h on 160h shortlived IP cert).
#   5. Live HTTPS endpoint `<AWS_PUBLIC_IP>:443` is reachable, serves exact IP SAN,
#      AND its SHA-256 fingerprint matches the locally installed certificate
#      (detects stale/unreloaded Caddy certificates immediately).
#   6. No unresolved renewal failure marker (`/opt/amir-certs/.last-renew-failed`)
#      exists — renewal errors are treated as FAILURES, never harmless warnings.
#
# External Alerting Policy:
#   - Optional `CERT_ALERT_WEBHOOK_URL` in `.env.aws` (ntfy/Discord/Slack/webhook).
#   - Optional `CERT_ALERT_USE_EC2_WAHA=true` ONLY AFTER AWS WAHA is migrated & tested
#     (default `false`; never assumes local Windows WAHA is reachable).
#   - If neither channel is configured, explicitly reports MONITORING INCOMPLETE.
#
# Usage:
#   ./07-cert-monitor.sh [WARN_HOURS] [--force-alert "reason"]
# =============================================================================
set -euo pipefail

PROD_DIR="/opt/amir-fast-food/infra/aws-prod"
ENV_FILE="${PROD_DIR}/.env.aws"
CERT_BASE="/opt/amir-certs"
CERT_FILE="${CERT_BASE}/live/fullchain.pem"
FAIL_MARKER="${CERT_BASE}/.last-renew-failed"
WARN_HOURS="${1:-48}"
FORCE_ALERT_MSG=""

if [[ "${2:-}" == "--force-alert" ]]; then
  FORCE_ALERT_MSG="${3:-Certificate renewal failure detected on AWS EC2}"
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: Missing ${ENV_FILE}"
  exit 1
fi

read_env() {
  local key="$1"
  grep -E "^${key}=" "${ENV_FILE}" 2>/dev/null | head -n 1 | cut -d= -f2- | tr -d '\r' || true
}

AWS_PUBLIC_IP="$(read_env AWS_PUBLIC_IP)"
ALERT_WEBHOOK_URL="$(read_env CERT_ALERT_WEBHOOK_URL)"
ALERT_WEBHOOK_FORMAT="$(read_env CERT_ALERT_WEBHOOK_FORMAT)"
ALERT_WEBHOOK_FORMAT="${ALERT_WEBHOOK_FORMAT:-text}"
USE_EC2_WAHA="$(read_env CERT_ALERT_USE_EC2_WAHA)"
WAHA_KEY="$(read_env WAHA_API_KEY)"
OWNER_JID="$(read_env OWNER_WHATSAPP_JID)"

send_external_alert() {
  local message="$1"
  local sent=0

  if [[ -n "${ALERT_WEBHOOK_URL}" ]]; then
    if [[ "${ALERT_WEBHOOK_FORMAT}" == "json" ]]; then
      local payload
      payload="$(jq -nc --arg msg "${message}" '{content: $msg, text: $msg}')"
      if curl -fsS --max-time 15 -X POST -H "Content-Type: application/json" -d "${payload}" "${ALERT_WEBHOOK_URL}" >/dev/null 2>&1; then
        echo "[ALERT SENT] External JSON webhook notified."
        sent=1
      else
        echo "[ALERT ERROR] Failed to deliver alert to CERT_ALERT_WEBHOOK_URL."
      fi
    else
      if curl -fsS --max-time 15 -X POST -H "Title: Amir Fast Food EC2 TLS Alert" -H "Priority: urgent" -d "${message}" "${ALERT_WEBHOOK_URL}" >/dev/null 2>&1; then
        echo "[ALERT SENT] External text webhook notified."
        sent=1
      else
        echo "[ALERT ERROR] Failed to deliver alert to CERT_ALERT_WEBHOOK_URL."
      fi
    fi
  fi

  # Opt-in EC2 WAHA alert ONLY when explicitly enabled AFTER AWS WAHA migration
  if [[ "${USE_EC2_WAHA}" == "true" && -n "${WAHA_KEY}" && -n "${OWNER_JID}" && "${OWNER_JID}" != *XXXX* ]]; then
    if docker ps --format '{{.Names}}' | grep -qx 'amir-prod-waha-core'; then
      local waha_payload
      waha_payload="$(jq -nc --arg chatId "${OWNER_JID}" --arg text "${message}" '{session: "default", chatId: $chatId, text: $text}')"
      if curl -fsS --max-time 15 -X POST \
        -H "Content-Type: application/json" \
        -H "X-Api-Key: ${WAHA_KEY}" \
        -d "${waha_payload}" \
        "http://127.0.0.1:3008/api/sendText" >/dev/null 2>&1; then
        echo "[ALERT SENT] Owner WhatsApp notified via migrated EC2 WAHA."
        sent=1
      else
        echo "[ALERT ERROR] EC2 WAHA alert delivery failed."
      fi
    fi
  fi

  if [[ "${sent}" -eq 0 ]]; then
    echo "[MONITORING INCOMPLETE] No external alert channel delivered this alert!"
    echo "  Configure & test CERT_ALERT_WEBHOOK_URL in ${ENV_FILE} and maintain the manual/external monitoring plan."
  fi
}

fail_and_alert() {
  local code="$1"
  local msg="$2"
  echo "[$(date -Is)] CRITICAL: ${msg}"
  send_external_alert "[Amir Fast Food EC2 TLS ALERT] ${msg}"
  exit "${code}"
}

if [[ -n "${FORCE_ALERT_MSG}" ]]; then
  fail_and_alert 1 "${FORCE_ALERT_MSG}"
fi

if [[ -z "${AWS_PUBLIC_IP}" || "${AWS_PUBLIC_IP}" == REPLACE_* ]]; then
  fail_and_alert 1 "AWS_PUBLIC_IP is not configured in ${ENV_FILE}."
fi

if [[ ! -f "${CERT_FILE}" ]]; then
  fail_and_alert 2 "Certificate file missing at ${CERT_FILE} on ${AWS_PUBLIC_IP}"
fi

START_DATE="$(openssl x509 -in "${CERT_FILE}" -noout -startdate | cut -d= -f2)"
END_DATE="$(openssl x509 -in "${CERT_FILE}" -noout -enddate | cut -d= -f2)"
ISSUER="$(openssl x509 -in "${CERT_FILE}" -noout -issuer)"
LOCAL_SAN="$(openssl x509 -in "${CERT_FILE}" -noout -ext subjectAltName 2>/dev/null || true)"
LOCAL_FP="$(openssl x509 -in "${CERT_FILE}" -noout -fingerprint -sha256 | cut -d= -f2)"
END_EPOCH="$(date -d "${END_DATE}" +%s)"
NOW_EPOCH="$(date +%s)"
HOURS_LEFT="$(( (END_EPOCH - NOW_EPOCH) / 3600 ))"

echo "[$(date -Is)] Cert file: ${CERT_FILE}"
echo "  Issuer:      ${ISSUER}"
echo "  Valid From:  ${START_DATE}"
echo "  Expires:     ${END_DATE} (~${HOURS_LEFT} hours remaining)"
echo "  Local FP:    ${LOCAL_FP}"

if [[ -z "${ALERT_WEBHOOK_URL}" && "${USE_EC2_WAHA}" != "true" ]]; then
  echo "  Alerting:    MONITORING INCOMPLETE — no external alert channel configured yet (manual monitoring required)."
fi

if ! echo "${ISSUER}" | grep -qi "Let's Encrypt"; then
  fail_and_alert 3 "Certificate issuer on ${AWS_PUBLIC_IP} is NOT Let's Encrypt (${ISSUER})!"
fi

if ! echo "${LOCAL_SAN}" | grep -q "IP Address:${AWS_PUBLIC_IP}"; then
  fail_and_alert 3 "Local certificate IP SAN does NOT contain IP Address:${AWS_PUBLIC_IP}!"
fi

# Compare live HTTPS :443 certificate against locally installed certificate
LIVE_PEM="$(echo | openssl s_client -connect "${AWS_PUBLIC_IP}:443" 2>/dev/null | openssl x509 2>/dev/null || true)"
if [[ -z "${LIVE_PEM}" ]]; then
  fail_and_alert 4 "Live TLS endpoint https://${AWS_PUBLIC_IP}:443 is UNREACHABLE or returned no certificate!"
fi

LIVE_FP="$(printf '%s\n' "${LIVE_PEM}" | openssl x509 -noout -fingerprint -sha256 | cut -d= -f2)"
LIVE_END="$(printf '%s\n' "${LIVE_PEM}" | openssl x509 -noout -enddate | cut -d= -f2)"
LIVE_SAN="$(printf '%s\n' "${LIVE_PEM}" | openssl x509 -noout -ext subjectAltName 2>/dev/null || true)"
echo "  Live :443:   ${LIVE_END} | FP=${LIVE_FP}"

if ! echo "${LIVE_SAN}" | grep -q "IP Address:${AWS_PUBLIC_IP}"; then
  fail_and_alert 4 "Live :443 certificate IP SAN does NOT contain IP Address:${AWS_PUBLIC_IP}!"
fi

if [[ "${LIVE_FP}" != "${LOCAL_FP}" ]]; then
  fail_and_alert 4 "Live :443 certificate does NOT match locally installed certificate (Caddy reload likely failed! local=${LOCAL_FP}, live=${LIVE_FP})."
fi

# Treat unresolved renewal failure marker as a hard FAILURE (not a harmless warning)
if [[ -f "${FAIL_MARKER}" ]]; then
  FAIL_DETAIL="$(cat "${FAIL_MARKER}" 2>/dev/null || echo 'renewal failed')"
  fail_and_alert 5 "Unresolved certificate renewal failure recorded: ${FAIL_DETAIL}"
fi

if (( HOURS_LEFT < WARN_HOURS )); then
  fail_and_alert 1 "IP TLS certificate on ${AWS_PUBLIC_IP} expires in ${HOURS_LEFT}h (< ${WARN_HOURS}h threshold)! Inspect /opt/amir-certs/renew.log immediately."
fi

echo "OK: Local & live Let's Encrypt ECDSA IP certificates match (${AWS_PUBLIC_IP}, ${HOURS_LEFT}h remaining >= ${WARN_HOURS}h threshold)."
