#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CHECK_SCRIPT="${ROOT_DIR}/scripts/check-environment.sh"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

assert_contains() {
  local haystack="$1"
  local needle="$2"

  if [[ "${haystack}" != *"${needle}"* ]]; then
    fail "expected output to contain: ${needle}"
  fi
}

if [[ ! -f "${CHECK_SCRIPT}" ]]; then
  fail "missing scripts/check-environment.sh"
fi

missing_script="$(mktemp -t crypto-radar-missing-check.XXXXXX)"
rm -f "${missing_script}"

if bash "${missing_script}" >/tmp/check-environment-missing.out 2>/tmp/check-environment-missing.err; then
  fail "expected missing scripts/check-environment.sh execution to fail"
fi

output="$(bash "${CHECK_SCRIPT}")"

assert_contains "${output}" "node version"
assert_contains "${output}" "pnpm version"
assert_contains "${output}" "python version"
assert_contains "${output}" "mysql client"
assert_contains "${output}" "chrome cdp port"
assert_contains "${output}" "ssh YOUR_SERVER_IP"

printf 'PASS: environment check output contains required labels\n'
