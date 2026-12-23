#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Let's Encrypt IP-Address Certificate Issuance & Safe Auto-Renewal
# =============================================================================
# Uses acme.sh with Let's Encrypt's `shortlived` profile (~6-day / 160-hour cert)
# for direct HTTPS on your Oracle Reserved Public IPv4 — ZERO domain required.
#
# Safety guarantees:
#   - Failed renewal NEVER overwrites or destroys the previous valid certificate.
#   - Caddy reloads ONLY after reload-caddy-safe.sh validates the new cert, key,
#     and Caddyfile syntax cleanly.
#   - 12-hour cron with --days 3 gives ~88 hours (~7 retry attempts) before expiry.
# =============================================================================
set -euo pipefail

PROD_DIR="/opt/amir-fast-food/infra/oracle-prod"
ENV_FILE="${PROD_DIR}/.env.oracle"
CERT_BASE="/opt/amir-certs"
ACME_HOME="${CERT_BASE}/acme"
WEBROOT="${CERT_BASE}/webroot"
LIVE_DIR="${CERT_BASE}/live"
RELOAD_SCRIPT="${CERT_BASE}/reload-caddy-safe.sh"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: Missing ${ENV_FILE}. Create it from .env.oracle.example first (chmod 600)."
  exit 1
fi

ORACLE_PUBLIC_IP="$(grep -E '^ORACLE_PUBLIC_IP=' "${ENV_FILE}" | cut -d= -f2- | tr -d '\r')"
ACME_EMAIL="$(grep -E '^ACME_EMAIL=' "${ENV_FILE}" | cut -d= -f2- | tr -d '\r')"

if [[ -z "${ORACLE_PUBLIC_IP}" || "${ORACLE_PUBLIC_IP}" == REPLACE_* ]]; then
  echo "ERROR: Set a valid IPv4 address in ORACLE_PUBLIC_IP inside ${ENV_FILE}."
  exit 1
fi

if ! [[ "${ORACLE_PUBLIC_IP}" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  echo "ERROR: ORACLE_PUBLIC_IP='${ORACLE_PUBLIC_IP}' is not a valid IPv4 address."
  exit 1
fi

if [[ -z "${ACME_EMAIL}" || "${ACME_EMAIL}" == YOUR_EMAIL* ]]; then
  echo "ERROR: Set a valid email address in ACME_EMAIL inside ${ENV_FILE}."
  exit 1
fi

mkdir -p "${ACME_HOME}" "${WEBROOT}/.well-known/acme-challenge" "${LIVE_DIR}"
chmod 755 "${CERT_BASE}" "${WEBROOT}" "${WEBROOT}/.well-known" "${WEBROOT}/.well-known/acme-challenge" "${LIVE_DIR}"

echo "=== 1. Creating validated Caddy reload hook (${RELOAD_SCRIPT}) ==="
cat >"${RELOAD_SCRIPT}" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
LIVE_DIR="/opt/amir-certs/live"
# 1. Verify installed cert is valid for at least 24 more hours and key parses cleanly
openssl x509 -in "${LIVE_DIR}/fullchain.pem" -noout -checkend 86400
openssl pkey -in "${LIVE_DIR}/privkey.pem" -noout >/dev/null
chmod 644 "${LIVE_DIR}/fullchain.pem"
chmod 600 "${LIVE_DIR}/privkey.pem"
# 2. Only reload Caddy if running AND Caddyfile validates cleanly
if docker ps --format '{{.Names}}' | grep -qx 'amir-prod-caddy'; then
  docker exec amir-prod-caddy caddy validate --config /etc/caddy/Caddyfile >/dev/null
  docker exec amir-prod-caddy caddy reload --config /etc/caddy/Caddyfile
  echo "[$(date -Is)] Validated IP cert & hot-reloaded amir-prod-caddy successfully."
fi
EOF
chmod 700 "${RELOAD_SCRIPT}"

echo "=== 2. Installing acme.sh into ${ACME_HOME} ==="
if [[ ! -x "${ACME_HOME}/acme.sh" ]]; then
  TMP_ACME="/tmp/acme.sh-install"
  rm -rf "${TMP_ACME}"
  git clone --depth 1 https://github.com/acmesh-official/acme.sh.git "${TMP_ACME}"
  (cd "${TMP_ACME}" && ./acme.sh --install --nocron --home "${ACME_HOME}" --config-home "${CERT_BASE}/config" --accountemail "${ACME_EMAIL}")
  rm -rf "${TMP_ACME}"
fi

ACME_BIN="${ACME_HOME}/acme.sh --home ${ACME_HOME} --config-home ${CERT_BASE}/config"

echo "=== 3. Selecting Let's Encrypt CA ==="
${ACME_BIN} --set-default-ca --server letsencrypt

echo "=== 4. Issuing Let's Encrypt short-lived IP certificate for ${ORACLE_PUBLIC_IP} ==="
if docker ps --format '{{.Names}}' | grep -qx 'amir-prod-caddy'; then
  echo "Caddy is running -> using zero-downtime webroot HTTP-01 mode (${WEBROOT})..."
  ${ACME_BIN} --issue \
    --server letsencrypt \
    --cert-profile shortlived \
    --days 3 \
    -d "${ORACLE_PUBLIC_IP}" \
    -w "${WEBROOT}"
else
  echo "Caddy is stopped -> using standalone HTTP-01 on port 80 for initial issuance..."
  echo "(Note: requires TCP port 80 open in Oracle Security List & UFW, and nothing else bound to port 80.)"
  sudo -E "${ACME_HOME}/acme.sh" --home "${ACME_HOME}" --config-home "${CERT_BASE}/config" --issue \
    --server letsencrypt \
    --cert-profile shortlived \
    --days 3 \
    -d "${ORACLE_PUBLIC_IP}" \
    --standalone --httpport 80
  sudo chown -R "$(id -u):$(id -g)" "${CERT_BASE}"
fi

echo "=== 5. Installing cert/key to ${LIVE_DIR} with validated Caddy reload hook ==="
${ACME_BIN} --install-cert -d "${ORACLE_PUBLIC_IP}" \
  --fullchain-file "${LIVE_DIR}/fullchain.pem" \
  --key-file "${LIVE_DIR}/privkey.pem" \
  --reloadcmd "${RELOAD_SCRIPT}"

chmod 644 "${LIVE_DIR}/fullchain.pem"
chmod 600 "${LIVE_DIR}/privkey.pem"

echo "=== 6. Switching saved renewal mode to webroot (${WEBROOT}) for zero-downtime renewals ==="
CONF_FILE="${CERT_BASE}/config/${ORACLE_PUBLIC_IP}_ecc/${ORACLE_PUBLIC_IP}.conf"
if [[ ! -f "${CONF_FILE}" ]]; then
  CONF_FILE="${CERT_BASE}/config/${ORACLE_PUBLIC_IP}/${ORACLE_PUBLIC_IP}.conf"
fi
if [[ -f "${CONF_FILE}" ]]; then
  sed -i "s|^Le_Webroot=.*|Le_Webroot='${WEBROOT}'|" "${CONF_FILE}"
fi

echo "=== 7. Installing 12-hour automatic renewal cron job & daily expiry monitor ==="
RENEW_CRON="17 */12 * * * ${ACME_HOME}/acme.sh --cron --home ${ACME_HOME} --config-home ${CERT_BASE}/config >> ${CERT_BASE}/renew.log 2>&1"
MON_CRON="0 9 * * * ${PROD_DIR}/scripts/07-cert-monitor.sh 48 >> ${CERT_BASE}/monitor.log 2>&1"
(crontab -l 2>/dev/null | grep -v "acme.sh --cron" | grep -v "07-cert-monitor.sh" || true; echo "${RENEW_CRON}"; echo "${MON_CRON}") | crontab -

echo "=== 8. Verifying issued certificate ==="
openssl x509 -in "${LIVE_DIR}/fullchain.pem" -noout -issuer -subject -dates -ext subjectAltName

echo ""
echo "DONE: Let's Encrypt IP certificate is installed, validated, and scheduled for 12-hour renewal checks (--days 3)."
