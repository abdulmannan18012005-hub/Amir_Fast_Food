#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — AWS EC2 Ubuntu 24.04 LTS (x86-64) Bootstrap Script (Idempotent)
# =============================================================================
# Target: AWS EC2 m7i-flex.large | ap-southeast-2 (Sydney) | 2 vCPU | 8 GiB RAM | 50 GiB gp3
# Run as ubuntu user with sudo:
#   chmod +x 01-ec2-bootstrap.sh && sudo ./01-ec2-bootstrap.sh
#
# Hardening & Idempotency Guarantees:
#   1. Validates an existing /swapfile (regular non-symlink file, root:root 600
#      permissions, valid Linux swap signature, >= 4 GiB size, active swap state,
#      and persistent /etc/fstab entry) without ever overwriting, truncating, or
#      reformatting it; aborts with a clear error if unsuitable.
#   2. Verifies BOTH Docker Engine (`docker info`) AND Docker Compose plugin
#      (`docker compose version`), installing/repairing missing components before exit.
#   3. Preserves SSH key-only hardening validated via `sshd -t` before reloading SSH.
#   4. Validates any existing /etc/docker/daemon.json (valid JSON object and required
#      json-file log rotation settings) without overwriting invalid/conflicting configs;
#      restarts Docker ONLY when newly installed or daemon.json is newly created.
#   5. Configures UFW (TCP 22, 80, 443 only) and fail2ban (`python3-systemd` +
#      `backend = systemd`, validated via `fail2ban-client -t`).
#   6. Installs `age` (Ubuntu 24.04 apt) and pre-pulls `alpine:3.20` & `caddy:2.10.0-alpine`.
#   7. Explicitly checks `/var/run/reboot-required` and reports if a reboot is needed.
# =============================================================================
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "ERROR: Please run with sudo: sudo ./01-ec2-bootstrap.sh"
  exit 1
fi

ARCH="$(uname -m)"
if [[ "${ARCH}" != "x86_64" ]]; then
  echo "WARNING: Expected x86_64 EC2 host, detected '${ARCH}'."
fi

TARGET_USER="${SUDO_USER:-ubuntu}"
if ! id "${TARGET_USER}" >/dev/null 2>&1; then
  echo "ERROR: Target user '${TARGET_USER}' does not exist."
  exit 1
fi

echo "=== 1. Updating Ubuntu 24.04 LTS, security upgrades & operational tools ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get upgrade -y
apt-get install -y ca-certificates curl gnupg lsb-release git ufw fail2ban python3-systemd \
  jq unzip unattended-upgrades sysstat openssl socat cron age file util-linux
timedatectl set-timezone Asia/Karachi
systemctl enable --now sysstat cron || true
dpkg-reconfigure -f noninteractive unattended-upgrades || true

echo "=== 2. Validating /etc/fstab and 4 GiB /swapfile (never overwrites, truncates, or reformats existing) ==="
EXPECTED_SWAP_BYTES=$((4 * 1024 * 1024 * 1024)) # 4 GiB (4,294,967,296 bytes)
PAGE_SIZE="$(getconf PAGESIZE 2>/dev/null || echo 4096)"
MIN_ACTIVE_SWAP_BYTES=$((EXPECTED_SWAP_BYTES - PAGE_SIZE))

validate_swap_fstab_entry() {
  awk '
    !/^[[:space:]]*#/ && NF >= 1 && $1 == "/swapfile" {
      matches++
      if (NF < 4 || NF > 6) {
        bad = 1
        next
      }
      if ($2 != "none" && $2 != "swap") {
        bad = 1
        next
      }
      if ($3 != "swap") {
        bad = 1
        next
      }
      if (NF >= 5 && $5 != "0") {
        bad = 1
        next
      }
      if (NF == 6 && $6 != "0") {
        bad = 1
        next
      }
      n = split($4, opts, ",")
      has_sw_or_defaults = 0
      has_forbidden = 0
      for (i = 1; i <= n; i++) {
        if (opts[i] == "" || opts[i] == "noauto" || opts[i] == "ro") {
          has_forbidden = 1
        }
        if (opts[i] == "sw" || opts[i] == "defaults") {
          has_sw_or_defaults = 1
        }
      }
      if (has_forbidden || !has_sw_or_defaults) {
        bad = 1
      }
    }
    END {
      if (matches == 0) {
        print "NONE"
      } else if (matches > 1) {
        print "DUPLICATE:" matches
      } else if (bad) {
        print "INVALID"
      } else {
        print "VALID"
      }
    }
  ' /etc/fstab
}

verify_active_swapfile() {
  local active_line active_size
  active_line="$(swapon --show=NAME,SIZE --bytes --noheadings | awk '$1 == "/swapfile" { print $1, $2; exit }')"
  if [[ -z "${active_line}" ]]; then
    return 1
  fi
  active_size="${active_line##* }"
  [[ "${active_size}" =~ ^[0-9]+$ ]] && (( active_size >= MIN_ACTIVE_SWAP_BYTES ))
}

# Pre-validate /etc/fstab BEFORE creating or activating any swapfile
if [[ ! -f /etc/fstab ]]; then
  echo "ERROR: /etc/fstab does not exist or is not a regular file. Aborting before any swap changes."
  exit 1
fi

FSTAB_NEEDS_APPEND=0
FSTAB_STATUS="$(validate_swap_fstab_entry)"
case "${FSTAB_STATUS}" in
  VALID)
    echo "Pre-validated existing /etc/fstab entry for /swapfile."
    ;;
  NONE)
    FSTAB_NEEDS_APPEND=1
    echo "No existing /swapfile entry in /etc/fstab — will append after /swapfile is verified/created."
    ;;
  DUPLICATE:*)
    echo "ERROR: Found ${FSTAB_STATUS#DUPLICATE:} entries for /swapfile in /etc/fstab. Aborting before any swap changes; resolve duplicates manually."
    exit 1
    ;;
  *)
    echo "ERROR: Existing /swapfile entry in /etc/fstab is malformed or conflicting (expected 4-6 fields, mount 'none'/'swap', fstype 'swap', options including 'sw' or 'defaults' without 'noauto'/'ro', and 0 0)."
    echo "Refusing to modify /etc/fstab or perform swap mutations automatically. Inspect /etc/fstab manually before rerunning."
    exit 1
    ;;
esac

if [[ -e /swapfile || -L /swapfile ]]; then
  echo "Found existing /swapfile — validating without overwriting, truncating, or reformatting..."
  if [[ -L /swapfile || ! -f /swapfile ]]; then
    echo "ERROR: /swapfile exists but is not a regular non-symlink file. Inspect manually before continuing."
    exit 1
  fi

  SWAP_OWNER="$(stat -c '%u:%g' /swapfile)"
  SWAP_MODE="$(stat -c '%a' /swapfile)"
  if [[ "${SWAP_OWNER}" != "0:0" || "${SWAP_MODE}" != "600" ]]; then
    echo "ERROR: Existing /swapfile has insecure ownership or permissions (owner=${SWAP_OWNER}, mode=${SWAP_MODE}; expected 0:0 and 600)."
    echo "Refusing to modify /swapfile automatically. Fix manually (e.g., sudo chown root:root /swapfile && sudo chmod 600 /swapfile) and rerun."
    exit 1
  fi

  SWAP_TYPE="$(blkid -p -o value -s TYPE /swapfile 2>/dev/null || true)"
  if [[ "${SWAP_TYPE}" != "swap" ]]; then
    if ! file -s /swapfile 2>/dev/null | grep -qi 'swap file'; then
      echo "ERROR: Existing /swapfile does NOT have a valid Linux swap signature (detected TYPE='${SWAP_TYPE:-unknown}')."
      echo "Refusing to overwrite, truncate, or reformat /swapfile. Inspect and resolve manually before rerunning."
      exit 1
    fi
  fi

  SWAP_BYTES="$(stat -c '%s' /swapfile)"
  if ! [[ "${SWAP_BYTES}" =~ ^[0-9]+$ ]] || (( SWAP_BYTES < EXPECTED_SWAP_BYTES )); then
    echo "ERROR: Existing /swapfile is smaller than expected (${SWAP_BYTES} bytes; expected >= 4 GiB / ${EXPECTED_SWAP_BYTES} bytes)."
    echo "Refusing to overwrite, truncate, or resize /swapfile automatically. Resolve manually and rerun."
    exit 1
  fi

  if ! verify_active_swapfile; then
    if swapon --show=NAME --noheadings | awk '$1 == "/swapfile" { found=1 } END { exit !found }'; then
      echo "ERROR: /swapfile is active in swapon, but its reported active swap size is smaller than expected (>= ${MIN_ACTIVE_SWAP_BYTES} bytes)."
      echo "Refusing to reformat or recreate /swapfile automatically. Inspect manually (swapon --show --bytes) before rerunning."
      exit 1
    fi
    echo "Existing valid /swapfile (${SWAP_BYTES} bytes) is inactive — activating with swapon..."
    swapon /swapfile
  fi
  if ! verify_active_swapfile; then
    echo "ERROR: /swapfile failed active swap verification after swapon (inspect: swapon --show --bytes)."
    exit 1
  fi
  echo "Validated existing active /swapfile (${SWAP_BYTES} bytes, owner=${SWAP_OWNER}, mode=${SWAP_MODE})."
else
  echo "Creating new 4 GiB /swapfile..."
  fallocate -l "${EXPECTED_SWAP_BYTES}" /swapfile
  chown root:root /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  if ! verify_active_swapfile; then
    echo "ERROR: Newly created /swapfile failed active swap verification (inspect: swapon --show --bytes)."
    exit 1
  fi
  echo "Created and activated 4 GiB /swapfile (${EXPECTED_SWAP_BYTES} bytes)."
fi

# Safely append persistent /etc/fstab entry if absent, then re-verify
if [[ "${FSTAB_NEEDS_APPEND}" -eq 1 ]]; then
  if [[ -s /etc/fstab ]] && [[ -n "$(tail -c 1 /etc/fstab)" ]]; then
    printf '\n' >> /etc/fstab
  fi
  printf '/swapfile none swap sw 0 0\n' >> /etc/fstab
  echo "Added /swapfile entry to /etc/fstab."
fi

FSTAB_POST_STATUS="$(validate_swap_fstab_entry)"
if [[ "${FSTAB_POST_STATUS}" != "VALID" ]]; then
  echo "ERROR: Post-check validation of /etc/fstab failed for /swapfile (status=${FSTAB_POST_STATUS})."
  exit 1
fi
echo "Verified persistent /etc/fstab entry for /swapfile."

cat >/etc/sysctl.d/99-amir-swap.conf <<'EOF'
vm.swappiness=10
vm.vfs_cache_pressure=50
EOF
sysctl --system >/dev/null

echo "=== 3. Installing / verifying Docker Engine & Docker Compose plugin (amd64) ==="
ensure_docker_apt_repo() {
  if [[ ! -f /etc/apt/sources.list.d/docker.list || ! -f /etc/apt/keyrings/docker.asc ]]; then
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    echo \
      "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
      $(. /etc/os-release && echo "${VERSION_CODENAME}") stable" \
      > /etc/apt/sources.list.d/docker.list
    apt-get update -y
  fi
}

DOCKER_NEWLY_INSTALLED=0
MISSING_PKGS=()
command -v docker >/dev/null 2>&1 || MISSING_PKGS+=(docker-ce docker-ce-cli containerd.io)
docker compose version >/dev/null 2>&1 || MISSING_PKGS+=(docker-compose-plugin)
docker buildx version >/dev/null 2>&1 || MISSING_PKGS+=(docker-buildx-plugin)

if [[ "${#MISSING_PKGS[@]}" -gt 0 ]]; then
  echo "Installing / repairing Docker packages: ${MISSING_PKGS[*]}"
  ensure_docker_apt_repo
  apt-get install -y "${MISSING_PKGS[@]}"
  DOCKER_NEWLY_INSTALLED=1
fi

# Configure daemon-wide JSON log rotation so container logs never fill the 50 GiB gp3 disk.
# If /etc/docker/daemon.json exists, parse and validate its JSON and required logging settings
# without ever overwriting an invalid or conflicting configuration.
# Restart Docker ONLY when newly installed or daemon.json is newly created.
mkdir -p /etc/docker
DAEMON_JSON="/etc/docker/daemon.json"
DOCKER_CFG_CHANGED=0
REQUIRED_LOG_DRIVER="json-file"
REQUIRED_LOG_MAX_SIZE="10m"
REQUIRED_LOG_MAX_FILE="3"

if [[ -e "${DAEMON_JSON}" || -L "${DAEMON_JSON}" ]]; then
  echo "Found existing ${DAEMON_JSON} — validating JSON and required logging settings without overwriting..."
  if [[ -L "${DAEMON_JSON}" || ! -f "${DAEMON_JSON}" ]]; then
    echo "ERROR: ${DAEMON_JSON} exists but is not a regular non-symlink file. Inspect manually before continuing."
    exit 1
  fi
  if ! jq -s -e 'length == 1 and (.[0] | type == "object")' "${DAEMON_JSON}" >/dev/null 2>&1; then
    echo "ERROR: Existing ${DAEMON_JSON} is invalid JSON, empty, or not a single JSON object."
    echo "Refusing to overwrite ${DAEMON_JSON} automatically. Fix it manually and rerun."
    exit 1
  fi

  CUR_LOG_DRIVER="$(jq -r 'if (has("log-driver") | not) then "<missing>" elif (."log-driver" | type) == "string" then ."log-driver" else "<" + (."log-driver" | type) + ">" end' "${DAEMON_JSON}")"
  CUR_LOG_OPTS_TYPE="$(jq -r 'if (has("log-opts") | not) then "missing" else (."log-opts" | type) end' "${DAEMON_JSON}")"
  CUR_LOG_MAX_SIZE="$(jq -r 'if (."log-opts" | type) != "object" or (."log-opts" | has("max-size") | not) then "<missing>" elif (."log-opts"."max-size" | type) == "string" then ."log-opts"."max-size" else "<" + (."log-opts"."max-size" | type) + ">" end' "${DAEMON_JSON}")"
  CUR_LOG_MAX_FILE="$(jq -r 'if (."log-opts" | type) != "object" or (."log-opts" | has("max-file") | not) then "<missing>" elif (."log-opts"."max-file" | type) == "string" then ."log-opts"."max-file" else "<" + (."log-opts"."max-file" | type) + ">" end' "${DAEMON_JSON}")"

  if ! jq -e \
    --arg drv "${REQUIRED_LOG_DRIVER}" \
    --arg max_size "${REQUIRED_LOG_MAX_SIZE}" \
    --arg max_file "${REQUIRED_LOG_MAX_FILE}" \
    '(."log-driver" == $drv) and ((."log-opts" | type) == "object") and (."log-opts"."max-size" == $max_size) and (."log-opts"."max-file" == $max_file)' \
    "${DAEMON_JSON}" >/dev/null; then
    echo "ERROR: Existing ${DAEMON_JSON} has missing or conflicting Docker logging configuration."
    echo "  Detected: log-driver='${CUR_LOG_DRIVER}', log-opts(type=${CUR_LOG_OPTS_TYPE}), max-size='${CUR_LOG_MAX_SIZE}', max-file='${CUR_LOG_MAX_FILE}'"
    echo "  Required: log-driver='${REQUIRED_LOG_DRIVER}', log-opts={\"max-size\": \"${REQUIRED_LOG_MAX_SIZE}\", \"max-file\": \"${REQUIRED_LOG_MAX_FILE}\"}"
    echo "Refusing to overwrite ${DAEMON_JSON} automatically. Update it manually to include the required logging settings and rerun."
    exit 1
  fi
  echo "Validated existing ${DAEMON_JSON} (log-driver=${REQUIRED_LOG_DRIVER}, max-size=${REQUIRED_LOG_MAX_SIZE}, max-file=${REQUIRED_LOG_MAX_FILE})."
else
  echo "Creating ${DAEMON_JSON} with Docker json-file log rotation..."
  DAEMON_TMP="$(mktemp)"
  cat >"${DAEMON_TMP}" <<EOF
{
  "log-driver": "${REQUIRED_LOG_DRIVER}",
  "log-opts": {
    "max-size": "${REQUIRED_LOG_MAX_SIZE}",
    "max-file": "${REQUIRED_LOG_MAX_FILE}"
  }
}
EOF
  if ! jq -s -e 'length == 1 and (.[0] | type == "object")' "${DAEMON_TMP}" >/dev/null 2>&1; then
    rm -f "${DAEMON_TMP}"
    echo "ERROR: Generated ${DAEMON_JSON} failed JSON validation."
    exit 1
  fi
  install -m 644 "${DAEMON_TMP}" "${DAEMON_JSON}"
  rm -f "${DAEMON_TMP}"
  DOCKER_CFG_CHANGED=1
  echo "Created ${DAEMON_JSON} (log-driver=${REQUIRED_LOG_DRIVER}, max-size=${REQUIRED_LOG_MAX_SIZE}, max-file=${REQUIRED_LOG_MAX_FILE})."
fi

systemctl enable --now docker
if [[ "${DOCKER_NEWLY_INSTALLED}" -eq 1 || "${DOCKER_CFG_CHANGED}" -eq 1 ]]; then
  echo "Applying Docker Engine / daemon.json configuration..."
  systemctl restart docker
else
  echo "Docker Engine & daemon.json unchanged; skipping Docker restart to protect running containers."
fi
usermod -aG docker "${TARGET_USER}" || true

# Explicitly verify BOTH Docker Engine AND Docker Compose plugin before continuing
docker --version >/dev/null
docker info >/dev/null
docker compose version >/dev/null
echo "Verified Docker Engine ($(docker --version)) and Compose ($(docker compose version))."

echo "=== 4. Pre-pulling helper Docker images for TLS issuance & automated backups ==="
docker pull alpine:3.20 >/dev/null
docker pull caddy:2.10.0-alpine >/dev/null

echo "=== 5. Hardening SSH (key-only access preserved; validated with sshd -t before reload) ==="
mkdir -p /etc/ssh/sshd_config.d
SSH_DROPIN="/etc/ssh/sshd_config.d/99-amir-hardening.conf"
SSH_TMP="$(mktemp)"
cat >"${SSH_TMP}" <<'EOF'
# Amir Fast Food EC2 SSH Hardening — preserves AWS EC2 key-based login for ubuntu
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
MaxAuthTries 4
X11Forwarding no
EOF
if [[ ! -f "${SSH_DROPIN}" ]] || ! cmp -s "${SSH_TMP}" "${SSH_DROPIN}"; then
  install -m 644 "${SSH_TMP}" "${SSH_DROPIN}"
  if sshd -t; then
    systemctl reload ssh 2>/dev/null || systemctl reload sshd
    echo "SSH hardening validated (sshd -t) and reloaded cleanly."
  else
    rm -f "${SSH_DROPIN}"
    echo "ERROR: sshd -t validation failed; reverted ${SSH_DROPIN} to protect SSH access!"
    exit 1
  fi
else
  echo "SSH hardening config already up to date."
fi
rm -f "${SSH_TMP}"

echo "=== 6. Hardening Host Firewall (UFW: ONLY TCP 22, TCP 80, TCP 443) ==="
# Allow TCP 22 BEFORE enabling UFW so active SSH sessions stay reachable.
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment 'SSH (restrict source CIDR in AWS Security Group)'
ufw allow 80/tcp comment 'HTTP ACME HTTP-01 validation & redirect to HTTPS'
ufw allow 443/tcp comment 'HTTPS Chatwoot via Caddy'
ufw --force enable

echo "=== 7. Configuring & validating fail2ban with systemd backend (Ubuntu 24.04 compatible) ==="
F2B_TMP="$(mktemp)"
cat >"${F2B_TMP}" <<'EOF'
[DEFAULT]
bantime = 1h
findtime = 10m
maxretry = 5

[sshd]
enabled = true
backend = systemd
port = ssh
EOF
F2B_CHANGED=0
if [[ ! -f /etc/fail2ban/jail.local ]] || ! cmp -s "${F2B_TMP}" /etc/fail2ban/jail.local; then
  install -m 644 "${F2B_TMP}" /etc/fail2ban/jail.local
  F2B_CHANGED=1
fi
rm -f "${F2B_TMP}"

fail2ban-client -t
systemctl enable --now fail2ban
if [[ "${F2B_CHANGED}" -eq 1 ]]; then
  systemctl restart fail2ban
fi
fail2ban-client status sshd

echo "=== 8. Preparing application, certificate, and private backup directories ==="
mkdir -p /opt/amir-fast-food /opt/amir-backups/daily /opt/amir-backups/encrypted /opt/amir-backups/.staging \
  /opt/amir-certs/live /opt/amir-certs/webroot
chown -R "${TARGET_USER}:${TARGET_USER}" /opt/amir-fast-food /opt/amir-backups /opt/amir-certs
chmod 700 /opt/amir-backups /opt/amir-backups/daily /opt/amir-backups/encrypted /opt/amir-backups/.staging

echo ""
echo "=== AWS EC2 Bootstrap Complete ==="
echo "Architecture: $(uname -m)"
echo "OS:           $(lsb_release -ds)"
echo "Docker:       $(docker --version)"
echo "Compose:      $(docker compose version)"
echo "age:          $(age --version)"
echo "Memory & Swap:"
free -h
swapon --show
echo "Disk (/):"
df -h /
echo "UFW Status:"
ufw status numbered

echo ""
if [[ -f /var/run/reboot-required ]]; then
  echo "============================================================================"
  echo "REBOOT REQUIRED: Ubuntu package upgrades require a kernel/system reboot."
  if [[ -f /var/run/reboot-required.pkgs ]]; then
    echo "Packages requesting reboot:"
    sed 's/^/  - /' /var/run/reboot-required.pkgs
  fi
  echo "Run: sudo reboot   (wait ~60s, then SSH back in as '${TARGET_USER}')"
  echo "============================================================================"
else
  echo "Reboot status: No reboot required."
  echo "IMPORTANT: Log out and SSH back in so group 'docker' takes effect for user '${TARGET_USER}'."
fi
