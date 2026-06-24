#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/crypto-radar}"
RUNTIME_ENV_FILE="${RUNTIME_ENV_FILE:-/etc/crypto-radar/crypto-radar-runtime.env}"
MIGRATION_ENV_FILE="${MIGRATION_ENV_FILE:-/etc/crypto-radar/crypto-radar-migration.env}"
SERVICE_USER="${SERVICE_USER:-crypto-radar}"
DEPLOY_USER="${DEPLOY_USER:-${SUDO_USER:-}}"
PYTHON_BIN="${PYTHON_BIN:-python3.11}"
PIP_INDEX_URL="${PIP_INDEX_URL:-https://mirrors.aliyun.com/pypi/simple/}"
PIP_TIMEOUT_SECONDS="${PIP_TIMEOUT_SECONDS:-120}"
PIP_RETRIES="${PIP_RETRIES:-5}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "请使用 sudo 运行：sudo APP_DIR=$APP_DIR bash infra/deploy/deploy-local.sh"
  exit 1
fi

if [[ ! -f "$RUNTIME_ENV_FILE" ]]; then
  echo "缺少运行时环境文件：$RUNTIME_ENV_FILE"
  echo "请先复制 infra/deploy/crypto-radar-runtime.env.example 并填写真实数据库密码。"
  exit 1
fi

if [[ ! -f "$MIGRATION_ENV_FILE" ]]; then
  echo "缺少迁移环境文件：$MIGRATION_ENV_FILE"
  echo "请先复制 infra/deploy/crypto-radar-migration.env.example 并填写真实数据库密码。"
  exit 1
fi

if [[ -z "$DEPLOY_USER" || "$DEPLOY_USER" == "root" ]]; then
  echo "请通过普通部署用户执行 sudo，或显式设置 DEPLOY_USER=<user>。"
  exit 1
fi

if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
  echo "部署用户不存在：$DEPLOY_USER"
  exit 1
fi

case "$APP_DIR" in
  /opt/crypto-radar)
    ;;
  *)
    echo "APP_DIR 只允许是 /opt/crypto-radar，当前为：$APP_DIR"
    exit 1
    ;;
esac

if [[ "$(pwd)" != "$APP_DIR" ]]; then
  echo "请在 $APP_DIR 目录执行本脚本，或设置 APP_DIR 指向当前项目目录。"
  exit 1
fi

if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
fi

install -d -o "$SERVICE_USER" -g "$SERVICE_USER" "$APP_DIR/.next-cache" "$APP_DIR/logs"
install -d -o "$DEPLOY_USER" -g "$DEPLOY_USER" \
  "$APP_DIR/apps/web/.next" \
  "$APP_DIR/apps/web/node_modules" \
  "$APP_DIR/apps/web/public" \
  "$APP_DIR/services/api/.venv" \
  "$APP_DIR/node_modules"
chown -R "$DEPLOY_USER:$DEPLOY_USER" \
  "$APP_DIR/apps/web/.next" \
  "$APP_DIR/apps/web/node_modules" \
  "$APP_DIR/apps/web/public" \
  "$APP_DIR/services/api/.venv" \
  "$APP_DIR/node_modules"

run_as_deploy_user() {
  sudo -H -u "$DEPLOY_USER" env \
    -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY \
    -u all_proxy -u ALL_PROXY \
    bash -c "unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY; cd '$APP_DIR' && $*"
}

corepack enable
run_as_deploy_user "pnpm install --frozen-lockfile"
run_as_deploy_user "node scripts/deployment-fingerprint.mjs --write --output apps/web/public/deployment.json"

next_dir="$APP_DIR/apps/web/.next"
next_backup=""
if [[ -d "$next_dir" ]]; then
  next_backup="$APP_DIR/apps/web/.next.previous.$(date +%Y%m%d%H%M%S)"
  mv "$next_dir" "$next_backup"
  install -d -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$next_dir"
fi
if ! run_as_deploy_user "pnpm --filter @crypto-radar/web build"; then
  if [[ -n "$next_backup" && -d "$next_backup" ]]; then
    rm -rf "$next_dir"
    mv "$next_backup" "$next_dir"
  fi
  echo "Web 构建失败，已保留或恢复上一版 .next。"
  exit 1
fi
if [[ -n "$next_backup" && -d "$next_backup" ]]; then
  rm -rf "$next_backup"
fi

run_as_deploy_user "$PYTHON_BIN -m venv services/api/.venv"
run_as_deploy_user ". services/api/.venv/bin/activate && PIP_INDEX_URL='$PIP_INDEX_URL' PIP_DEFAULT_TIMEOUT='$PIP_TIMEOUT_SECONDS' python -m pip install --retries '$PIP_RETRIES' -r services/api/requirements-dev.txt"

python3 infra/deploy/validate_deploy_env.py "$RUNTIME_ENV_FILE" "$MIGRATION_ENV_FILE" >/dev/null

"$PYTHON_BIN" infra/deploy/run_migrations.py --runtime-env "$RUNTIME_ENV_FILE" --migration-env "$MIGRATION_ENV_FILE" --api-dir "$APP_DIR/services/api"

install -D -m 0644 infra/deploy/crypto-radar-api.service /etc/systemd/system/crypto-radar-api.service
install -D -m 0644 infra/deploy/crypto-radar-web.service /etc/systemd/system/crypto-radar-web.service
systemctl daemon-reload
systemctl enable crypto-radar-api.service crypto-radar-web.service
systemctl restart crypto-radar-api.service crypto-radar-web.service
systemctl --no-pager status crypto-radar-api.service crypto-radar-web.service

api_port="$(python3 - "$RUNTIME_ENV_FILE" <<'PY'
import sys
from pathlib import Path

port = "8000"
for raw in Path(sys.argv[1]).read_text(encoding="utf-8").splitlines():
    line = raw.strip()
    if line.startswith("API_PORT="):
        port = line.split("=", 1)[1].strip().strip("'\"") or port
print(port)
PY
)"
web_port="$(python3 - "$RUNTIME_ENV_FILE" <<'PY'
import sys
from pathlib import Path

port = "3000"
for raw in Path(sys.argv[1]).read_text(encoding="utf-8").splitlines():
    line = raw.strip()
    if line.startswith("WEB_PORT="):
        port = line.split("=", 1)[1].strip().strip("'\"") or port
print(port)
PY
)"

host_ip="$(hostname -I | awk '{print $1}')"
api_base="http://${host_ip}:${api_port}"
web_base="http://${host_ip}:${web_port}"

echo "服务已重启，执行部署后门禁："
echo "API: ${api_base}/health"
echo "Web: ${web_base}/radar"

for attempt in {1..20}; do
  if curl -fsS "${api_base}/health" >/dev/null 2>&1 &&
    curl -fsS "${web_base}/radar" >/dev/null 2>&1 &&
    curl -fsS "${web_base}/deployment.json" >/dev/null 2>&1; then
    break
  fi
  if [[ "$attempt" -eq 20 ]]; then
    echo "部署后健康检查失败。"
    exit 1
  fi
  sleep 1
done

run_check_body="$(mktemp)"
trap 'rm -f "$run_check_body"' EXIT
run_status="$(curl -sS -o "$run_check_body" -w '%{http_code}' -X POST "${api_base}/api/discovery/run")"
if [[ "$run_status" != "403" ]]; then
  echo "部署后门禁失败：/api/discovery/run 应返回 403，实际 ${run_status}"
  cat "$run_check_body"
  exit 1
fi

python3 - "$api_base" <<'PY'
import json
import sys
from urllib.request import urlopen

api_base = sys.argv[1]
with urlopen(f"{api_base}/api/discovery/status", timeout=5) as response:
    payload = json.loads(response.read().decode("utf-8"))
if payload.get("enabled") is not False:
    raise SystemExit("部署后门禁失败：服务器自动发现未禁用。")
PY

echo "部署后门禁通过。"
