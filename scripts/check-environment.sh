#!/usr/bin/env bash
set -euo pipefail

printf 'node version: '
node -v

printf 'corepack available: '
corepack --version

printf 'pnpm version: '
pnpm -v

printf 'python version: '
python3 --version

printf 'mysql client: '
mysql --version || true

printf 'chrome cdp port: '
curl -sS --max-time 2 http://127.0.0.1:9222/json/version || true
printf '\n'

printf 'ssh YOUR_SERVER_IP: '
ssh -o BatchMode=yes -o ConnectTimeout=5 YOUR_SERVER_IP 'hostname' || true
