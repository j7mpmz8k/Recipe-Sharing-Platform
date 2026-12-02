#!/usr/bin/env bash
# scripts/deploy_prod.sh
# Connects over SSH to trigger a clean deployment of the 'master' branch on production.
# Assumes you have already pushed and merged your changes into 'master' on GitHub.

set -eo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# Auto-load variables from .env in the project root if present
ENV_FILE="${ENV_FILE:-${PROJECT_ROOT}/.env}"
if [ -f "${ENV_FILE}" ]; then
    set -a
    # shellcheck disable=SC1090
    . "${ENV_FILE}"
    set +a
fi

AUTO_CONFIRM=false
for arg in "$@"; do
    case "$arg" in
        -y|--yes|-f|--force)
            AUTO_CONFIRM=true
            ;;
        *)
            if [[ "$arg" != -* ]]; then
                PROD_SSH_HOST="$arg"
            fi
            ;;
    esac
done

PROD_SSH_PORT="${PROD_SSH_PORT:-48222}"

if [ -z "$PROD_SSH_HOST" ]; then
    echo "[Error] PROD_SSH_HOST is not configured in .env. Aborted."
    exit 1
fi

DEPLOY_BRANCH="master"

echo "=================================================="
echo "   Recipe Sharing Platform - Production Deploy    "
echo "=================================================="
echo "  Target Server:    ${PROD_SSH_HOST}:${PROD_SSH_PORT}"
echo "  Target Branch:    ${DEPLOY_BRANCH}"
echo "  Action:           Pull & deploy merged '${DEPLOY_BRANCH}' (no local push)"
echo ""

if [ "$AUTO_CONFIRM" != "true" ]; then
    read -rp "🚀 Deploy latest '${DEPLOY_BRANCH}' to production? [y/N]: " CONFIRM
    if [[ ! "$CONFIRM" =~ ^[Yy]$ ]]; then
        echo "Deployment canceled by user."
        exit 0
    fi
fi

echo ""
echo "==> Connecting to production server to deploy '${DEPLOY_BRANCH}'..."
ssh -p "${PROD_SSH_PORT}" "${PROD_SSH_HOST}" 'bash -s' << 'EOF'
    set -eo pipefail
    cd ~/docker_services/recipe-sharing-platform

    echo "==> Ensuring repository is on master branch..."
    git checkout master

    echo "==> Syncing to latest merged master from origin..."
    git fetch origin master
    git reset --hard origin/master

    # Bypass Windows Docker Desktop's "desktop.exe" credential helper when deploying
    # to WSL 2 over SSH (native Linux hosts never reference "desktop.exe" and skip this).
    if grep -q '"desktop.exe"' ~/.docker/config.json 2>/dev/null && ! command -v docker-credential-desktop.exe >/dev/null 2>&1; then
        TMP_DOCKER_CFG="$(mktemp -d)"
        echo "{}" > "${TMP_DOCKER_CFG}/config.json"
        export DOCKER_CONFIG="${TMP_DOCKER_CFG}"
        trap 'rm -rf "${TMP_DOCKER_CFG}"' EXIT
    fi

    echo "==> Building container image..."
    docker compose build --pull

    echo "==> Starting updated services..."
    docker compose up -d --remove-orphans

    echo "==> Ensuring database schema is up to date..."
    docker compose exec -T db psql -U postgres -d recipe_db -c "ALTER TABLE invites ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMP WITH TIME ZONE;" || true
    docker compose exec -T db psql -U postgres -d recipe_db -c "ALTER TABLE recipes ADD COLUMN IF NOT EXISTS category VARCHAR(50) DEFAULT 'Other';" || true
    docker compose exec -T db psql -U postgres -d recipe_db -c "ALTER TABLE recipes ADD COLUMN IF NOT EXISTS is_featured BOOLEAN DEFAULT FALSE;" || true
    docker compose exec -T db psql -U postgres -d recipe_db -c "CREATE TABLE IF NOT EXISTS recipe_images (id SERIAL PRIMARY KEY, recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE, filename VARCHAR(255) NOT NULL, thumb_filename VARCHAR(255) NOT NULL, is_cover BOOLEAN NOT NULL DEFAULT FALSE, sort_order INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP);" || true
    docker compose exec -T db psql -U postgres -d recipe_db -c "CREATE INDEX IF NOT EXISTS idx_recipe_images_recipe_id ON recipe_images (recipe_id, is_cover DESC, sort_order ASC, id ASC);" || true

    echo "==> Cleaning up unused images..."
    docker image prune -f

    echo "==> Production services status:"
    docker compose ps
EOF

echo ""
echo "✓ Production deployment of master completed successfully!"
