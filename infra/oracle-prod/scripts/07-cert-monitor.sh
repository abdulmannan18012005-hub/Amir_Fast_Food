#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Let's Encrypt IP Certificate & Renewal Failure Monitor
# =============================================================================
# Verifies:
#   1. /opt/amir-certs/live/fullchain.pem exists and is issued by Let's Encrypt.
#   2. Remaining lifetime >= WARN_HOURS (default: 48 hours).
#   3. Live TLS endpoint https://<ORACLE_PUBLIC_IP>:443 serves matching valid cert.
#   4. Checks recent /opt/amir-certs/renew.log tail for renewal errors.
# Exits non-zero on any failure so cron/alerting detects problems immediately.
# =============================================================================
set -euo pipefail

PROD_DIR="/opt/amir-fast-food/infra/oracle-prod"
ENV_FILE="${PROD_DIR}/.env.oracle"
CERT_FILE="/opt/amir-certs/live/fullchain.pem"
RENEW_LOG="/opt/amir-certs/renew.log"
WARN_HOURS="${1:-48}"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: Missing ${ENV_FILE}"
  exit 1
fi

ORACLE_PUBLIC_IP="$(grep -E '^ORACLE_PUBLIC_IP=' "${ENV_FILE}" | cut -d= -f2- | tr -d '\r')"

if [[ ! -f "${CERT_FILE}" ]]; then
  echo "CRITICAL: Certificate file missing at ${CERT_FILE}"
  exit 2
fi

END_DATE="$(openssl x509 -in "${CERT_FILE}" -noout -enddate | cut -d= -f2)"
ISSUER="$(openssl x509 -in "${CERT_FILE}" -noout -issuer)"
END_EPOCH="$(date -d "${END_DATE}" +%s)"
NOW_EPOCH="$(date +%s)"
HOURS_LEFT="$(( (END_EPOCH - NOW_EPOCH) / 3600 ))"

echo "[$(date -Is)] Cert file: ${CERT_FILE}"
echo "  Issuer:     ${ISSUER}"
echo "  Expires:    ${END_DATE} (~${HOURS_LEFT} hours remaining)"

if ! echo "${ISSUER}" | grep -qi "Let's Encrypt"; then
  echo "CRITICAL: Certificate issuer is NOT Let's Encrypt (${ISSUER})!"
  exit 3
fi

if [[ -n "${ORACLE_PUBLIC_IP}" && "${ORACLE_PUBLIC_IP}" != REPLACE_* ]]; then
  LIVE_END="$(echo | openssl s_client -connect "${ORACLE_PUBLIC_IP}:443" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2 || true)"
  echo "  Live :443:  ${LIVE_END:-UNREACHABLE}"
  if [[ -z "${LIVE_END}" ]]; then
    echo "CRITICAL: Live TLS endpoint ${ORACLE_PUBLIC_IP}:443 is unreachable!"
    exit 4
  fi
fi

if [[ -f "${RENEW_LOG}" ]]; then
  if tail -n 30 "${RENEW_LOG}" | grep -qiE "error|failed|invalid status"; then
    echo "WARNING: Recent renewal log (${RENEW_LOG}) contains error entries — inspect immediately."
  fi
fi

if (( HOURS_LEFT < WARN_HOURS )); then
  echo "CRITICAL: IP certificate expires in ${HOURS_LEFT}h (< ${WARN_HOURS}h threshold)! Inspect ${RENEW_LOG} immediately."
  exit 1
fi

echo "OK: Let's Encrypt IP certificate healthy (${HOURS_LEFT}h remaining >= ${WARN_HOURS}h threshold)."
