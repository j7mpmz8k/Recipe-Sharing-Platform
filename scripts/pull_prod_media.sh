#!/usr/bin/env bash
# scripts/pull_prod_media.sh
# Streams uploaded recipe photos from the production Docker volume (recipe_uploads) into local ./uploads over SSH.

set -eo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

ENV_FILE="${ENV_FILE:-${PROJECT_ROOT}/.env}"
if [ -f "${ENV_FILE}" ]; then
    set -a
    # shellcheck disable=SC1090
    . "${ENV_FILE}"
    set +a
fi

PROD_SSH_HOST="${PROD_SSH_HOST:-$1}"
PROD_SSH_PORT="${PROD_SSH_PORT:-48222}"
TARGET_DIR="${PROJECT_ROOT}/uploads"

if [ -z "$PROD_SSH_HOST" ]; then
    read -rp "Enter production SSH host (e.g. user@your-server-ip): " PROD_SSH_HOST
    if [ -z "$PROD_SSH_HOST" ]; then
        echo "[Error] Production SSH host is required. Aborted."
        exit 1
    fi
fi

mkdir -p "${TARGET_DIR}"

echo "Syncing recipe_uploads volume from ${PROD_SSH_HOST}:${PROD_SSH_PORT} -> ${TARGET_DIR} ..."
ssh -p "${PROD_SSH_PORT}" "${PROD_SSH_HOST}" \
    "docker run --rm -v recipe_uploads:/data:ro alpine tar czf - -C /data ." \
    | tar xzf - -C "${TARGET_DIR}"

echo "✓ Uploaded recipe photos synced to ${TARGET_DIR}!"
