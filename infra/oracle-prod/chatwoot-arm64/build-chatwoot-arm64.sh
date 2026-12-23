#!/usr/bin/env bash
# =============================================================================
# Build Chatwoot v3.16.0 natively on Oracle Cloud ARM64 (Ubuntu 24.04 LTS)
# =============================================================================
# Run this on the Oracle VPS BEFORE starting the 7 production containers so the
# full 8 GB RAM + 4 GB swap is available for Vite/Rails asset compilation.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUILD_DIR="/tmp/chatwoot-v3.16.0-src"
IMAGE_TAG="${1:-amir-chatwoot:v3.16.0-arm64}"

echo "=== Verifying architecture and memory ==="
ARCH="$(uname -m)"
echo "Host architecture: ${ARCH}"
free -h

if [[ "${ARCH}" != "aarch64" && "${ARCH}" != "arm64" ]]; then
  echo "WARNING: Host is ${ARCH}, not ARM64. On an x86_64 host, use official chatwoot/chatwoot:v3.16.0 directly or docker buildx --platform linux/arm64."
fi

echo "=== Cloning official Chatwoot v3.16.0 tag ==="
rm -rf "${BUILD_DIR}"
git clone --depth 1 --branch v3.16.0 https://github.com/chatwoot/chatwoot.git "${BUILD_DIR}"

echo "=== Building ${IMAGE_TAG} (takes ~10-18 min on 2 OCPU ARM64) ==="
docker build \
  -f "${SCRIPT_DIR}/Dockerfile.v3.16.0-arm64" \
  -t "${IMAGE_TAG}" \
  "${BUILD_DIR}"

echo "=== Cleaning temporary source checkout ==="
rm -rf "${BUILD_DIR}"

echo "=== Verifying built image architecture ==="
docker image inspect "${IMAGE_TAG}" --format 'Image={{index .RepoTags 0}} Arch={{.Architecture}} OS={{.Os}} Size={{.Size}}'
echo "DONE: ${IMAGE_TAG} is ready."
