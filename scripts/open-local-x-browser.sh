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

CDP_URL="${X_COLLECTOR_CDP_URL:-http://127.0.0.1:9222}"
CDP_PORT="${CDP_URL##*:}"
CDP_PORT="${CDP_PORT%%/*}"
PROFILE_DIR="${X_COLLECTOR_CHROME_PROFILE_DIR:-${PROJECT_DIR}/storage/chrome-x-profile}"
CHROME_APP="${X_COLLECTOR_CHROME_APP:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
CHROME_APP_BUNDLE="${X_COLLECTOR_CHROME_APP_BUNDLE:-Google Chrome}"

if [[ ! "$CDP_PORT" =~ ^[0-9]+$ ]]; then
  echo "X_COLLECTOR_CDP_URL 端口无效：${CDP_URL}" >&2
  exit 2
fi

if [[ ! -x "$CHROME_APP" ]]; then
  echo "未找到可执行 Chrome：${CHROME_APP}" >&2
  exit 2
fi

mkdir -p "$PROFILE_DIR" "${PROJECT_DIR}/logs"

open -na "$CHROME_APP_BUNDLE" --args \
  --remote-debugging-port="$CDP_PORT" \
  --user-data-dir="$PROFILE_DIR" \
  --no-first-run \
  --new-window \
  "https://x.com/home"

echo "已打开本地可见 Chrome。"
echo "CDP：${CDP_URL}"
echo "独立资料目录：${PROFILE_DIR}"
echo "请只在这个窗口完成 X 登录；系统不会读取私信、通知、cookie 或执行互动动作。"
