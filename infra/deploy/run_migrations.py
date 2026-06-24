#!/usr/bin/env python3
import argparse
import os
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from validate_deploy_env import load_env_files, validate_env


def run_migrations(
    *,
    runtime_env: Path,
    migration_env: Path,
    api_dir: Path,
    python_bin: str | None = None,
) -> int:
    api_dir = api_dir.resolve()
    values = load_env_files([runtime_env, migration_env])
    validate_env(values)

    env = os.environ.copy()
    env.update(values)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    command = [
        python_bin or str(api_dir / ".venv/bin/python"),
        "-m",
        "alembic",
        "-c",
        "alembic.ini",
        "upgrade",
        "head",
    ]
    result = subprocess.run(command, cwd=api_dir, env=env, check=False)
    return result.returncode


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="安全执行 Crypto Radar 数据库迁移。")
    parser.add_argument("--runtime-env", required=True, type=Path)
    parser.add_argument("--migration-env", required=True, type=Path)
    parser.add_argument("--api-dir", required=True, type=Path)
    parser.add_argument("--python-bin")
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    return run_migrations(
        runtime_env=args.runtime_env,
        migration_env=args.migration_env,
        api_dir=args.api_dir,
        python_bin=args.python_bin,
    )


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
