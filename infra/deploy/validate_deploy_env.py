#!/usr/bin/env python3
import sys
from pathlib import Path


ALLOWED_ENV_KEYS = {
    "MYSQL_HOST",
    "MYSQL_PORT",
    "MYSQL_DATABASE",
    "MYSQL_USER",
    "MYSQL_PASSWORD",
    "MYSQL_MIGRATION_USER",
    "MYSQL_MIGRATION_PASSWORD",
    "AI_PROVIDER",
    "AI_MODEL",
    "AI_TIMEOUT_SECONDS",
    "AI_MAX_INPUT_CHARS",
    "AI_API_KEY",
    "DISCOVERY_AUTO_ENABLED",
    "DISCOVERY_INTERVAL_SECONDS",
    "DISCOVERY_INITIAL_DELAY_SECONDS",
    "DISCOVERY_INGEST_TOKEN",
    "API_HOST",
    "API_PORT",
    "WEB_HOST",
    "WEB_PORT",
}


def load_env_files(paths: list[Path]) -> dict[str, str]:
    values: dict[str, str] = {}
    for path in paths:
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            if "=" not in line:
                raise ValueError(f"环境变量行格式错误：{raw}")
            key, value = line.split("=", 1)
            key = key.strip()
            if key not in ALLOWED_ENV_KEYS:
                raise ValueError(f"不允许的环境变量：{key}")
            values[key] = value.strip().strip("'\"")
    return values


def validate_env(values: dict[str, str]) -> None:
    for required in ("MYSQL_PASSWORD", "MYSQL_MIGRATION_PASSWORD", "DISCOVERY_INGEST_TOKEN"):
        if not values.get(required) or values[required] == "change-me":
            raise ValueError(f"{required} 必须填写真实值")
    token = values["DISCOVERY_INGEST_TOKEN"]
    if len(token) < 32:
        raise ValueError("DISCOVERY_INGEST_TOKEN 长度不能少于 32 位")
    auto_enabled = values.get("DISCOVERY_AUTO_ENABLED", "false").strip().lower()
    if auto_enabled not in {"false", "0", "no", "off"}:
        raise ValueError("生产部署必须设置 DISCOVERY_AUTO_ENABLED=false")


def export_shell(values: dict[str, str]) -> str:
    validate_env(values)
    return "ENV_OK"


def main(argv: list[str]) -> int:
    try:
        values = load_env_files([Path(item) for item in argv])
        validate_env(values)
        print("ENV_OK")
        return 0
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
