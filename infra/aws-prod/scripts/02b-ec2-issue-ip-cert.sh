#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Let's Encrypt ECDSA IP-Address Certificate Issuance & Safe Renewal (Section 7)
# =============================================================================
# Cron Ownership:
#   - Must be run as user `ubuntu` (NEVER as root) so all files under /opt/amir-certs
#     and all cron entries belong explicitly to `ubuntu`.
#
# Guarantees:
#   - Validates strict IPv4 octets (0-255).
#   - Uses pinned acme.sh release tag (3.1.8, verified commit SHA) — never an
#     unpinned floating master branch checkout.
#   - Issues Let's Encrypt `shortlived` (~160h) ECDSA (`--keylength ec-384`) IP cert
#     natively in webroot mode (zero `sed` config rewriting).
#   - Installs with explicit `--ecc` and verifies issuer (`Let's Encrypt`), exact
#     IP SAN (`IP Address:<AWS_PUBLIC_IP>`), validity period, and Caddyfile syntax.
#   - If Caddy is running, reloads Caddy ONLY after `caddy validate` succeeds and
#     verifies live `:443` certificate fingerprint matches the newly installed cert.
#   - Treats ANY renewal failure as a hard failure (writes `.last-renew-failed`
#     marker and invokes `07-cert-monitor.sh --force-alert`), never a silent warning.
# =============================================================================
set -euo pipefail

if [[ "${EUID}" -eq 0 ]]; then
  echo "ERROR: Run this script as user 'ubuntu' (not root) so cron jobs & cert files are owned by ubuntu."
  exit 1
fi

CRON_USER="$(id -un)"
PROD_DIR="/opt/amir-fast-food/infra/aws-prod"
ENV_FILE="${PROD_DIR}/.env.aws"
CADDYFILE="${PROD_DIR}/caddy/Caddyfile"
CERT_BASE="/opt/amir-certs"
ACME_HOME="${CERT_BASE}/acme"
ACME_CFG="${CERT_BASE}/config"
WEBROOT="${CERT_BASE}/webroot"
LIVE_DIR="${CERT_BASE}/live"
RELOAD_SCRIPT="${CERT_BASE}/reload-caddy-safe.sh"
RENEW_RUNNER="${CERT_BASE}/run-acme-renew.sh"
FAIL_MARKER="${CERT_BASE}/.last-renew-failed"
TEMP_HTTP_CONT="amir-acme-http01-temp"
# Verified acme.sh release tag & exact annotated commit SHA (supports --cert-profile shortlived + ec-384 + IP certs)
ACME_VERSION="3.1.8"
ACME_COMMIT="b97f768379c96213161ff2f8d2ae8a67dbf0411b"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: Missing ${ENV_FILE}. Create it from .env.aws.example first (chmod 600)."
  exit 1
fi

AWS_PUBLIC_IP="$(grep -E '^AWS_PUBLIC_IP=' "${ENV_FILE}" | head -n 1 | cut -d= -f2- | tr -d '\r')"
ACME_EMAIL="$(grep -E '^ACME_EMAIL=' "${ENV_FILE}" | head -n 1 | cut -d= -f2- | tr -d '\r')"

validate_ipv4() {
  local ip="$1"
  [[ "${ip}" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || return 1
  local IFS='.'
  read -r o1 o2 o3 o4 <<< "${ip}"
  for o in "${o1}" "${o2}" "${o3}" "${o4}"; do
    (( 10#${o} >= 0 && 10#${o} <= 255 )) || return 1
  done
  return 0
}

if [[ -z "${AWS_PUBLIC_IP}" || "${AWS_PUBLIC_IP}" == REPLACE_* ]] || ! validate_ipv4 "${AWS_PUBLIC_IP}"; then
  echo "ERROR: AWS_PUBLIC_IP='${AWS_PUBLIC_IP}' in ${ENV_FILE} is not a valid IPv4 address."
  exit 1
fi

if [[ -z "${ACME_EMAIL}" || "${ACME_EMAIL}" == YOUR_EMAIL* ]]; then
  echo "ERROR: Set a valid email address in ACME_EMAIL inside ${ENV_FILE}."
  exit 1
fi

cleanup_temp_http() {
  docker rm -f "${TEMP_HTTP_CONT}" >/dev/null 2>&1 || true
}
trap cleanup_temp_http EXIT

mkdir -p "${ACME_HOME}" "${ACME_CFG}" "${WEBROOT}/.well-known/acme-challenge" "${LIVE_DIR}"
chmod 755 "${CERT_BASE}" "${WEBROOT}" "${WEBROOT}/.well-known" "${WEBROOT}/.well-known/acme-challenge" "${LIVE_DIR}"
touch "${CERT_BASE}/renew.log" "${CERT_BASE}/monitor.log"
chmod 600 "${CERT_BASE}/renew.log" "${CERT_BASE}/monitor.log"

echo "=== 1. Creating validated Caddy reload hook (${RELOAD_SCRIPT}) ==="
cat >"${RELOAD_SCRIPT}" <<EOF
#!/usr/bin/env bash
set -euo pipefail
LIVE_DIR="/opt/amir-certs/live"
AWS_PUBLIC_IP="${AWS_PUBLIC_IP}"

# 1. Verify installed cert is valid for >= 24h, issued by Let's Encrypt, and matches IP SAN
openssl x509 -in "\${LIVE_DIR}/fullchain.pem" -noout -checkend 86400
openssl pkey -in "\${LIVE_DIR}/privkey.pem" -noout >/dev/null
openssl x509 -in "\${LIVE_DIR}/fullchain.pem" -noout -issuer | grep -qi "Let's Encrypt"
openssl x509 -in "\${LIVE_DIR}/fullchain.pem" -noout -ext subjectAltName | grep -q "IP Address:\${AWS_PUBLIC_IP}"
chmod 644 "\${LIVE_DIR}/fullchain.pem"
chmod 600 "\${LIVE_DIR}/privkey.pem"

LOCAL_FP="\$(openssl x509 -in "\${LIVE_DIR}/fullchain.pem" -noout -fingerprint -sha256 | cut -d= -f2)"

# 2. Validate Caddyfile BEFORE reloading Caddy, then verify live :443 serves matching cert fingerprint
if docker ps --format '{{.Names}}' | grep -qx 'amir-prod-caddy'; then
  docker exec amir-prod-caddy caddy validate --config /etc/caddy/Caddyfile >/dev/null
  docker exec amir-prod-caddy caddy reload --config /etc/caddy/Caddyfile --force
  sleep 2
  LIVE_FP="\$(echo | openssl s_client -connect "\${AWS_PUBLIC_IP}:443" 2>/dev/null | openssl x509 -noout -fingerprint -sha256 2>/dev/null | cut -d= -f2 || true)"
  if [[ -z "\${LIVE_FP}" || "\${LIVE_FP}" != "\${LOCAL_FP}" ]]; then
    echo "[\$(date -Is)] ERROR: Caddy reload verification failed! local_fp=\${LOCAL_FP} live_fp=\${LIVE_FP:-UNREACHABLE}"
    exit 1
  fi
  echo "[\$(date -Is)] Validated IP cert, reloaded amir-prod-caddy & confirmed live :443 fingerprint match (\${LOCAL_FP})."
else
  echo "[\$(date -Is)] Validated IP cert & IP SAN cleanly (amir-prod-caddy not running yet)."
fi
EOF
chmod 700 "${RELOAD_SCRIPT}"
bash -n "${RELOAD_SCRIPT}"

echo "=== 2. Installing pinned acme.sh release v${ACME_VERSION} into ${ACME_HOME} ==="
if [[ ! -x "${ACME_HOME}/acme.sh" ]]; then
  TMP_ACME="$(mktemp -d)"
  git clone --branch "${ACME_VERSION}" --depth 1 https://github.com/acmesh-official/acme.sh.git "${TMP_ACME}"
  ACTUAL_COMMIT="$(git -C "${TMP_ACME}" rev-parse HEAD)"
  if [[ "${ACTUAL_COMMIT}" != "${ACME_COMMIT}" ]]; then
    rm -rf "${TMP_ACME}"
    echo "ERROR: Pinned acme.sh tag '${ACME_VERSION}' resolved to unexpected commit '${ACTUAL_COMMIT}' (expected '${ACME_COMMIT}')!"
    exit 1
  fi
  (cd "${TMP_ACME}" && ./acme.sh --install --nocron --home "${ACME_HOME}" --config-home "${ACME_CFG}" --accountemail "${ACME_EMAIL}")
  rm -rf "${TMP_ACME}"
fi

ACME_CMD=("${ACME_HOME}/acme.sh" --home "${ACME_HOME}" --config-home "${ACME_CFG}")

echo "=== 3. Selecting Let's Encrypt CA ==="
"${ACME_CMD[@]}" --set-default-ca --server letsencrypt

echo "=== 4. Issuing Let's Encrypt short-lived ECDSA IP certificate in native WEBROOT mode ==="
if docker ps --format '{{.Names}}' | grep -qx 'amir-prod-caddy'; then
  echo "amir-prod-caddy is running -> using live zero-downtime webroot (${WEBROOT})..."
else
  echo "amir-prod-caddy is stopped -> launching temporary port-80 webroot responder (${TEMP_HTTP_CONT})..."
  cleanup_temp_http
  docker run -d --name "${TEMP_HTTP_CONT}" \
    -p 80:80 \
    -v "${WEBROOT}:/var/www/acme-challenge:ro" \
    caddy:2.10.0-alpine \
    caddy file-server --listen :80 --root /var/www/acme-challenge >/dev/null
  sleep 2
fi

"${ACME_CMD[@]}" --issue \
  --server letsencrypt \
  --cert-profile shortlived \
  --keylength ec-384 \
  --days 3 \
  -d "${AWS_PUBLIC_IP}" \
  -w "${WEBROOT}"

cleanup_temp_http

echo "=== 5. Installing ECDSA cert/key to ${LIVE_DIR} with explicit --ecc & validated reload hook ==="
"${ACME_CMD[@]}" --install-cert --ecc -d "${AWS_PUBLIC_IP}" \
  --fullchain-file "${LIVE_DIR}/fullchain.pem" \
  --key-file "${LIVE_DIR}/privkey.pem" \
  --reloadcmd "${RELOAD_SCRIPT}"

chmod 644 "${LIVE_DIR}/fullchain.pem"
chmod 600 "${LIVE_DIR}/privkey.pem"
rm -f "${FAIL_MARKER}"

echo "=== 6. Verifying Issuer, Exact IP SAN, Validity Period, Saved Webroot & Caddyfile ==="
ISSUER="$(openssl x509 -in "${LIVE_DIR}/fullchain.pem" -noout -issuer)"
SAN="$(openssl x509 -in "${LIVE_DIR}/fullchain.pem" -noout -ext subjectAltName)"
END_DATE="$(openssl x509 -in "${LIVE_DIR}/fullchain.pem" -noout -enddate | cut -d= -f2)"
HOURS_LEFT="$(( ( $(date -d "${END_DATE}" +%s) - $(date +%s) ) / 3600 ))"

echo "  Issuer:  ${ISSUER}"
echo "  SAN:     $(echo "${SAN}" | tr '\n' ' ')"
echo "  Expires: ${END_DATE} (~${HOURS_LEFT}h remaining)"

if ! echo "${ISSUER}" | grep -qi "Let's Encrypt"; then
  echo "ERROR: Certificate issuer is not Let's Encrypt!"
  exit 1
fi
if ! echo "${SAN}" | grep -q "IP Address:${AWS_PUBLIC_IP}"; then
  echo "ERROR: Certificate SAN does not contain IP Address:${AWS_PUBLIC_IP}!"
  exit 1
fi
if (( HOURS_LEFT < 48 )); then
  echo "ERROR: Newly issued certificate has < 48h remaining (${HOURS_LEFT}h)!"
  exit 1
fi

CONF_FILE="${ACME_CFG}/${AWS_PUBLIC_IP}_ecc/${AWS_PUBLIC_IP}.conf"
if [[ ! -f "${CONF_FILE}" ]] || ! grep -q "Le_Webroot='${WEBROOT}'" "${CONF_FILE}"; then
  echo "ERROR: Expected ECDSA native webroot config missing in ${CONF_FILE}!"
  exit 1
fi

docker run --rm \
  -e "AWS_PUBLIC_IP=${AWS_PUBLIC_IP}" \
  -v "${CADDYFILE}:/etc/caddy/Caddyfile:ro" \
  -v "${LIVE_DIR}:/certs:ro" \
  -v "${WEBROOT}:/var/www/acme-challenge:ro" \
  caddy:2.10.0-alpine \
  caddy validate --config /etc/caddy/Caddyfile >/dev/null
echo "Verified Caddyfile cleanly against installed ECDSA IP certificate."

echo "=== 7. Installing explicit '${CRON_USER}' renewal & monitor cron jobs ==="
cat >"${RENEW_RUNNER}" <<EOF
#!/usr/bin/env bash
set -uo pipefail
FAIL_MARKER="${FAIL_MARKER}"
RUN_LOG="\$(mktemp "${CERT_BASE}/.renew-run.XXXXXX")"
trap 'rm -f "\${RUN_LOG}"' EXIT

"${ACME_HOME}/acme.sh" --cron --home "${ACME_HOME}" --config-home "${ACME_CFG}" >"\${RUN_LOG}" 2>&1
RC=\$?
cat "\${RUN_LOG}"

if [[ "\${RC}" -ne 0 ]] || grep -qiE "Reload error|Renew error|invalid status|Verify error" "\${RUN_LOG}"; then
  echo "[\$(date -Is)] ERROR: Renewal/reload failed (rc=\${RC}) on ${AWS_PUBLIC_IP}" | tee "\${FAIL_MARKER}"
  chmod 600 "\${FAIL_MARKER}"
  "${PROD_DIR}/scripts/07-cert-monitor.sh" 48 --force-alert "acme.sh renewal or Caddy reload failed (rc=\${RC}) on ${AWS_PUBLIC_IP}" || true
  exit 1
fi

rm -f "\${FAIL_MARKER}"
echo "[\$(date -Is)] OK: acme.sh --cron completed cleanly for ${AWS_PUBLIC_IP}."
EOF
chmod 700 "${RENEW_RUNNER}"
bash -n "${RENEW_RUNNER}"

RENEW_CRON="17 */12 * * * ${RENEW_RUNNER} >> ${CERT_BASE}/renew.log 2>&1"
MON_CRON="0 9 * * * ${PROD_DIR}/scripts/07-cert-monitor.sh 48 >> ${CERT_BASE}/monitor.log 2>&1"
(crontab -u "${CRON_USER}" -l 2>/dev/null | grep -v "acme.sh --cron" | grep -v "run-acme-renew.sh" | grep -v "07-cert-monitor.sh" || true; echo "${RENEW_CRON}"; echo "${MON_CRON}") | crontab -u "${CRON_USER}" -

echo "Installed crontab entries for user '${CRON_USER}':"
crontab -u "${CRON_USER}" -l | grep -E "run-acme-renew|07-cert-monitor"
echo "DONE: ECDSA short-lived IP certificate issued, verified, and scheduled under user '${CRON_USER}'."
