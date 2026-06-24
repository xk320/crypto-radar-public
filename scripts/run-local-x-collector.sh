#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${PROJECT_DIR}/storage/local-x-collector.env"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

export CRYPTO_RADAR_API_BASE_URL="${CRYPTO_RADAR_API_BASE_URL:-http://YOUR_SERVER_IP:8010}"
export X_COLLECTOR_CDP_URL="${X_COLLECTOR_CDP_URL:-http://127.0.0.1:9222}"
export X_COLLECTOR_STATE_PATH="${X_COLLECTOR_STATE_PATH:-storage/local-x-collector-state.json}"
export X_COLLECTOR_LOG_PATH="${X_COLLECTOR_LOG_PATH:-logs/local-x-collector.log}"
export X_COLLECTOR_DRY_RUN="${X_COLLECTOR_DRY_RUN:-true}"

cd "$PROJECT_DIR"
exec pnpm --dir apps/web exec node ../../scripts/local-x-collector.mjs
