#!/usr/bin/env bash
# =============================================================================
# Amir Fast Food — Oracle Cloud Ubuntu 24.04 ARM64 VPS Bootstrap Script
# =============================================================================
# Run ONCE on a fresh Oracle Cloud Ubuntu 24.04 LTS ARM64 VM as ubuntu user:
#   chmod +x 01-vps-bootstrap.sh && sudo ./01-vps-bootstrap.sh
#
# What this script does:
#   1. Updates Ubuntu 24.04, enables unattended security upgrades, installs
#      socat (for acme.sh IP cert issuance), sysstat (CPU/RAM/Net monitoring),
#      openssl, jq, fail2ban, and sets timezone to Asia/Karachi (PKT).
#   2. Creates a persistent 4 GB swapfile with vm.swappiness=10.
#   3. Installs official Docker Engine + Docker Compose plugin for ARM64.
#   4. Hardens Oracle iptables + UFW to allow ONLY TCP 22, TCP 80, TCP 443.
#   5. Prepares /opt/amir-fast-food, /opt/amir-backups (700), and /opt/amir-certs.
# =============================================================================
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "ERROR: Please run with sudo: sudo ./01-vps-bootstrap.sh"
  exit 1
fi

TARGET_USER="${SUDO_USER:-ubuntu}"

echo "=== 1. Updating Ubuntu 24.04, security upgrades & monitoring tools ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get upgrade -y
apt-get install -y ca-certificates curl gnupg lsb-release git ufw fail2ban jq unzip \
  unattended-upgrades sysstat openssl socat cron
timedatectl set-timezone Asia/Karachi
systemctl enable --now sysstat cron || true
dpkg-reconfigure -f noninteractive unattended-upgrades || true

echo "=== 2. Creating 4 GB swapfile (if not already present) ==="
if ! swapon --show | grep -q '/swapfile'; then
  fallocate -l 4G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
cat >/etc/sysctl.d/99-amir-swap.conf <<'EOF'
vm.swappiness=10
vm.vfs_cache_pressure=50
EOF
sysctl --system >/dev/null

echo "=== 3. Installing Docker Engine & Compose plugin (official repo) ==="
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "${VERSION_CODENAME}") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

systemctl enable --now docker
usermod -aG docker "${TARGET_USER}" || true

echo "=== 4. Hardening Firewall (ONLY TCP 22, TCP 80, TCP 443) ==="
add_iptables_before_reject() {
  local proto="$1"
  local port="$2"
  if iptables -C INPUT -p "${proto}" --dport "${port}" -j ACCEPT 2>/dev/null; then
    return 0
  fi
  local reject_line
  reject_line="$(iptables -L INPUT --line-numbers -n | awk '/REJECT/ {print $1; exit}')"
  if [[ -n "${reject_line}" ]]; then
    iptables -I INPUT "${reject_line}" -m state --state NEW -p "${proto}" --dport "${port}" -j ACCEPT
  else
    iptables -A INPUT -m state --state NEW -p "${proto}" --dport "${port}" -j ACCEPT
  fi
}

if command -v iptables >/dev/null 2>&1; then
  add_iptables_before_reject tcp 80
  add_iptables_before_reject tcp 443
  if command -v netfilter-persistent >/dev/null 2>&1; then
    netfilter-persistent save
  fi
fi

ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment 'SSH (restrict source IP in Oracle Security List)'
ufw allow 80/tcp comment 'HTTP ACME HTTP-01 validation & redirect'
ufw allow 443/tcp comment 'HTTPS Chatwoot via Caddy'
ufw --force enable

echo "=== 5. Enabling fail2ban SSH protection ==="
systemctl enable --now fail2ban

echo "=== 6. Preparing application, certificate, and private backup directories ==="
mkdir -p /opt/amir-fast-food /opt/amir-backups /opt/amir-certs/live /opt/amir-certs/webroot
chown -R "${TARGET_USER}:${TARGET_USER}" /opt/amir-fast-food /opt/amir-backups /opt/amir-certs
chmod 700 /opt/amir-backups

echo "=== Bootstrap Complete ==="
echo "Architecture: $(uname -m)"
echo "Docker:       $(docker --version)"
echo "Compose:      $(docker compose version)"
echo "Swap:"
swapon --show
echo "UFW Status:"
ufw status numbered
echo ""
echo "IMPORTANT: Log out and SSH back in so group 'docker' takes effect for user '${TARGET_USER}'."
