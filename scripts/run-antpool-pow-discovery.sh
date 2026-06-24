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

export PUBLIC_DISCOVERY_SOURCES="antpool_pow"
export PUBLIC_DISCOVERY_MAX_CANDIDATES="${ANTPOOL_POW_MAX_CANDIDATES:-50}"
export PUBLIC_DISCOVERY_SOURCE_LIMIT="${ANTPOOL_POW_SOURCE_LIMIT:-50}"
export PUBLIC_DISCOVERY_TIMEOUT_MS="${ANTPOOL_POW_TIMEOUT_MS:-30000}"
export ANTPOOL_POW_MAX_RETRIES="${ANTPOOL_POW_MAX_RETRIES:-1}"
export ANTPOOL_POW_MAX_RETRY_DELAY_MS="${ANTPOOL_POW_MAX_RETRY_DELAY_MS:-120000}"
export PUBLIC_DISCOVERY_LOCK_PATH="${ANTPOOL_POW_LOCK_PATH:-storage/antpool-pow-discovery.lock}"
export PUBLIC_DISCOVERY_LOG_PATH="${ANTPOOL_POW_LOG_PATH:-logs/local-public-source-discovery.log}"
export PUBLIC_DISCOVERY_RUN_ID="${PUBLIC_DISCOVERY_RUN_ID:-$(date -u +%Y%m%dT%H%M%SZ)}"

cd "$PROJECT_DIR"
exec node scripts/local-discovery-pipeline.mjs \
  --run-id "$PUBLIC_DISCOVERY_RUN_ID" \
  --skip-x \
  --skip-production-acceptance
