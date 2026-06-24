#!/usr/bin/env bash
set -euo pipefail

UID_VALUE="$(id -u)"

for LABEL in "com.crypto-radar.local-discovery" "com.crypto-radar.x-collector"; do
  PLIST="${HOME}/Library/LaunchAgents/${LABEL}.plist"
  launchctl bootout "gui/${UID_VALUE}" "$PLIST" >/dev/null 2>&1 || true
  rm -f "$PLIST"
  echo "已卸载本地自动化任务：${LABEL}"
done
