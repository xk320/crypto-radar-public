#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LABEL="com.crypto-radar.local-discovery"
PLIST="${HOME}/Library/LaunchAgents/${LABEL}.plist"
UID_VALUE="$(id -u)"

mkdir -p "${HOME}/Library/LaunchAgents" "${PROJECT_DIR}/logs" "${PROJECT_DIR}/storage"
chmod +x \
  "${PROJECT_DIR}/scripts/run-local-discovery-pipeline.sh" \
  "${PROJECT_DIR}/scripts/run-local-x-collector.sh" \
  "${PROJECT_DIR}/scripts/local-x-collector.mjs"

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${PROJECT_DIR}/scripts/run-local-discovery-pipeline.sh</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${PROJECT_DIR}</string>
  <key>StartInterval</key>
  <integer>7200</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${PROJECT_DIR}/logs/local-discovery-pipeline.launchd.out.log</string>
  <key>StandardErrorPath</key>
  <string>${PROJECT_DIR}/logs/local-discovery-pipeline.launchd.err.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/${UID_VALUE}" "$PLIST" >/dev/null 2>&1 || true
launchctl bootstrap "gui/${UID_VALUE}" "$PLIST"
launchctl enable "gui/${UID_VALUE}/${LABEL}"
launchctl kickstart -k "gui/${UID_VALUE}/${LABEL}" || true

echo "已安装本地多渠道发现流水线任务：${LABEL}"
echo "执行间隔：7200 秒"
echo "配置文件：${PROJECT_DIR}/storage/local-x-collector.env"
echo "流水线目录：${PROJECT_DIR}/runs/local-discovery/<run_id>"
