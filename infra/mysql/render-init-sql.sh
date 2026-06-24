#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_PATH="${SCRIPT_DIR}/00-create-database-and-users.sql.template"

MYSQL_DATABASE="${MYSQL_DATABASE:-crypto_radar}"
APP_USER="${APP_USER:-crypto_radar_app}"
MIGRATOR_USER="${MIGRATOR_USER:-crypto_radar_migrator}"
APP_HOST="${APP_HOST:-}"
APP_PASSWORD="${APP_PASSWORD:-}"
MIGRATOR_PASSWORD="${MIGRATOR_PASSWORD:-}"

fail() {
  printf 'render-init-sql: %s\n' "$1" >&2
  exit 1
}

[[ -n "${APP_PASSWORD}" ]] || fail "APP_PASSWORD must not be empty"
[[ -n "${MIGRATOR_PASSWORD}" ]] || fail "MIGRATOR_PASSWORD must not be empty"
[[ -n "${APP_HOST}" ]] || fail "APP_HOST must be set explicitly"
[[ "${APP_HOST}" != *"%"* ]] || fail "APP_HOST must not contain MySQL wildcard %"
[[ "${APP_HOST}" != *"_"* ]] || fail "APP_HOST must not contain MySQL wildcard _"
APP_USER_LOWER="$(printf '%s' "${APP_USER}" | tr '[:upper:]' '[:lower:]')"
MIGRATOR_USER_LOWER="$(printf '%s' "${MIGRATOR_USER}" | tr '[:upper:]' '[:lower:]')"
[[ "${APP_USER_LOWER}" != "root" ]] || fail "APP_USER must not be root"
[[ "${MIGRATOR_USER_LOWER}" != "root" ]] || fail "MIGRATOR_USER must not be root"

export MYSQL_DATABASE APP_USER MIGRATOR_USER APP_HOST APP_PASSWORD MIGRATOR_PASSWORD TEMPLATE_PATH

python3 - <<'PY'
import os
import re
from pathlib import Path


def sql_string(value: str) -> str:
    return value.replace("\\", "\\\\").replace("'", "''")


def sql_identifier(value: str) -> str:
    return value.replace("`", "``")


template = Path(os.environ["TEMPLATE_PATH"]).read_text(encoding="utf-8")
replacements = {
    "MYSQL_DATABASE_IDENTIFIER": sql_identifier(os.environ["MYSQL_DATABASE"]),
    "APP_USER": sql_string(os.environ["APP_USER"]),
    "MIGRATOR_USER": sql_string(os.environ["MIGRATOR_USER"]),
    "APP_HOST": sql_string(os.environ["APP_HOST"]),
    "APP_PASSWORD": sql_string(os.environ["APP_PASSWORD"]),
    "MIGRATOR_PASSWORD": sql_string(os.environ["MIGRATOR_PASSWORD"]),
}

rendered = template
for key, value in replacements.items():
    rendered = rendered.replace("${" + key + "}", value)

leftovers = sorted(set(re.findall(r"\$\{[^}]+\}", rendered)))
if leftovers:
    raise SystemExit(f"unreplaced placeholders: {', '.join(leftovers)}")

print(rendered, end="" if rendered.endswith("\n") else "\n")
PY
