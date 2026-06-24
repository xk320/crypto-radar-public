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
export CRYPTO_RADAR_WEB_BASE_URL="${CRYPTO_RADAR_WEB_BASE_URL:-http://YOUR_SERVER_IP:3000}"
export X_COLLECTOR_CDP_URL="${X_COLLECTOR_CDP_URL:-http://127.0.0.1:9222}"
export X_COLLECTOR_STATE_PATH="${X_COLLECTOR_STATE_PATH:-storage/local-x-collector-state.json}"
export X_COLLECTOR_LOG_PATH="${X_COLLECTOR_LOG_PATH:-logs/local-x-collector.log}"
export X_COLLECTOR_DRY_RUN="${X_COLLECTOR_DRY_RUN:-true}"
export PUBLIC_DISCOVERY_SOURCES="${PUBLIC_DISCOVERY_SOURCES:-airdrops_io,airdropalert,cryptorank_drophunting,dropstab,antpool_pow,bitcointalk_altcoins}"
export PUBLIC_DISCOVERY_MAX_CANDIDATES="${PUBLIC_DISCOVERY_MAX_CANDIDATES:-120}"
export LOCAL_DISCOVERY_REQUIRE_INGEST="${LOCAL_DISCOVERY_REQUIRE_INGEST:-true}"

cd "$PROJECT_DIR"

args=()
if [[ "${LOCAL_DISCOVERY_SUBMIT:-false}" == "true" ]]; then
  args+=(--submit)
fi
if [[ "${LOCAL_DISCOVERY_SKIP_X:-false}" == "true" ]]; then
  args+=(--skip-x)
fi
if [[ "${LOCAL_DISCOVERY_REQUIRE_INGEST:-true}" == "true" ]]; then
  args+=(--require-ingest)
fi
if [[ "${LOCAL_DISCOVERY_REQUIRE_X_READY:-false}" == "true" ]]; then
  args+=(--require-x-ready)
fi

exec node scripts/local-discovery-pipeline.mjs \
  --api-base-url "$CRYPTO_RADAR_API_BASE_URL" \
  --web-base-url "$CRYPTO_RADAR_WEB_BASE_URL" \
  --token-env DISCOVERY_INGEST_TOKEN \
  "${args[@]}"
