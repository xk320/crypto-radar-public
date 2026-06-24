import importlib.util
from pathlib import Path


def _load_validator():
    path = Path(__file__).resolve().parents[4] / "infra/deploy/validate_deploy_env.py"
    spec = importlib.util.spec_from_file_location("validate_deploy_env", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _load_migration_runner():
    path = Path(__file__).resolve().parents[4] / "infra/deploy/run_migrations.py"
    spec = importlib.util.spec_from_file_location("run_migrations", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_web_systemd_starts_next_without_runtime_pnpm() -> None:
    service_path = (
        Path(__file__).resolve().parents[4]
        / "infra/deploy/crypto-radar-web.service"
    )
    unit = service_path.read_text(encoding="utf-8")

    assert "node node_modules/next/dist/bin/next start" in unit
    assert "corepack pnpm exec next start" not in unit
    assert "COREPACK_HOME" not in unit


def test_deploy_env_allows_ingest_token_and_exports_values(tmp_path: Path) -> None:
    validator = _load_validator()
    runtime_env = tmp_path / "runtime.env"
    migration_env = tmp_path / "migration.env"
    runtime_env.write_text(
        "\n".join(
            [
                "MYSQL_HOST=YOUR_SERVER_IP",
                "MYSQL_DATABASE=crypto_radar",
                "MYSQL_USER=crypto_radar_app",
                "MYSQL_PASSWORD=runtime-secret",
                "DISCOVERY_AUTO_ENABLED=false",
                "DISCOVERY_INGEST_TOKEN=abcdefghijklmnopqrstuvwxyz123456",
                "API_PORT=8010",
            ]
        ),
        encoding="utf-8",
    )
    migration_env.write_text(
        "\n".join(
            [
                "MYSQL_MIGRATION_USER=crypto_radar_migrator",
                "MYSQL_MIGRATION_PASSWORD=migration-secret",
            ]
        ),
        encoding="utf-8",
    )

    values = validator.load_env_files([runtime_env, migration_env])
    result = validator.export_shell(values)

    assert result == "ENV_OK"
    assert "abcdefghijklmnopqrstuvwxyz123456" not in result


def test_deploy_env_rejects_missing_or_default_ingest_token(tmp_path: Path) -> None:
    validator = _load_validator()
    values = {
        "MYSQL_PASSWORD": "runtime-secret",
        "MYSQL_MIGRATION_PASSWORD": "migration-secret",
        "DISCOVERY_INGEST_TOKEN": "change-me",
    }

    try:
        validator.export_shell(values)
    except ValueError as exc:
        assert "DISCOVERY_INGEST_TOKEN 必须填写真实值" in str(exc)
    else:
        raise AssertionError("default ingest token must be rejected")


def test_deploy_env_rejects_enabled_server_discovery() -> None:
    validator = _load_validator()
    values = {
        "MYSQL_PASSWORD": "runtime-secret",
        "MYSQL_MIGRATION_PASSWORD": "migration-secret",
        "DISCOVERY_INGEST_TOKEN": "abcdefghijklmnopqrstuvwxyz123456",
        "DISCOVERY_AUTO_ENABLED": "true",
    }

    try:
        validator.export_shell(values)
    except ValueError as exc:
        assert "DISCOVERY_AUTO_ENABLED=false" in str(exc)
    else:
        raise AssertionError("production deploy must reject server-side discovery")


def test_migration_runner_does_not_put_secrets_in_argv(tmp_path: Path, monkeypatch) -> None:
    runner = _load_migration_runner()
    runtime_env = tmp_path / "runtime.env"
    migration_env = tmp_path / "migration.env"
    api_dir = tmp_path / "services/api"
    api_dir.mkdir(parents=True)
    runtime_env.write_text(
        "\n".join(
            [
                "MYSQL_PASSWORD=runtime-secret",
                "DISCOVERY_AUTO_ENABLED=false",
                "DISCOVERY_INGEST_TOKEN=abcdefghijklmnopqrstuvwxyz123456",
            ]
        ),
        encoding="utf-8",
    )
    migration_env.write_text("MYSQL_MIGRATION_PASSWORD=migration-secret\n", encoding="utf-8")
    observed = {}

    def fake_run(command, *, cwd, env, check):
        observed["command"] = command
        observed["cwd"] = cwd
        observed["env"] = env
        observed["check"] = check

        class Result:
            returncode = 0

        return Result()

    monkeypatch.setattr(runner.subprocess, "run", fake_run)

    result = runner.run_migrations(
        runtime_env=runtime_env,
        migration_env=migration_env,
        api_dir=api_dir,
        python_bin="/venv/bin/python",
    )

    assert result == 0
    assert observed["command"] == [
        "/venv/bin/python",
        "-m",
        "alembic",
        "-c",
        "alembic.ini",
        "upgrade",
        "head",
    ]
    assert "runtime-secret" not in " ".join(observed["command"])
    assert "migration-secret" not in " ".join(observed["command"])
    assert observed["env"]["MYSQL_PASSWORD"] == "runtime-secret"
    assert observed["env"]["MYSQL_MIGRATION_PASSWORD"] == "migration-secret"
    assert observed["env"]["PYTHONDONTWRITEBYTECODE"] == "1"


def test_migration_runner_resolves_relative_api_dir_before_building_python_path(
    tmp_path: Path,
    monkeypatch,
) -> None:
    runner = _load_migration_runner()
    runtime_env = tmp_path / "runtime.env"
    migration_env = tmp_path / "migration.env"
    api_dir = tmp_path / "services/api"
    api_dir.mkdir(parents=True)
    runtime_env.write_text(
        "\n".join(
            [
                "MYSQL_PASSWORD=runtime-secret",
                "DISCOVERY_AUTO_ENABLED=false",
                "DISCOVERY_INGEST_TOKEN=abcdefghijklmnopqrstuvwxyz123456",
            ]
        ),
        encoding="utf-8",
    )
    migration_env.write_text("MYSQL_MIGRATION_PASSWORD=migration-secret\n", encoding="utf-8")
    observed = {}

    def fake_run(command, *, cwd, env, check):
        observed["command"] = command
        observed["cwd"] = cwd

        class Result:
            returncode = 0

        return Result()

    monkeypatch.setattr(runner.subprocess, "run", fake_run)
    monkeypatch.chdir(tmp_path)

    result = runner.run_migrations(
        runtime_env=Path("runtime.env"),
        migration_env=Path("migration.env"),
        api_dir=Path("services/api"),
    )

    assert result == 0
    assert observed["cwd"] == api_dir.resolve()
    assert observed["command"][0] == str(api_dir.resolve() / ".venv/bin/python")


def test_deploy_script_does_not_source_secret_env_files() -> None:
    script = (Path(__file__).resolve().parents[4] / "infra/deploy/deploy-local.sh").read_text(
        encoding="utf-8"
    )

    assert "source '$RUNTIME_ENV_FILE'" not in script
    assert "source '$MIGRATION_ENV_FILE'" not in script
    assert "run_migrations.py" in script
    assert "run_as_deploy_user \"$PYTHON_BIN infra/deploy/run_migrations.py" not in script
    assert "--api-dir \"$APP_DIR/services/api\"" in script


def test_deploy_health_retry_suppresses_transient_curl_errors() -> None:
    script = (Path(__file__).resolve().parents[4] / "infra/deploy/deploy-local.sh").read_text(
        encoding="utf-8"
    )

    assert 'curl -fsS "${api_base}/health" >/dev/null 2>&1' in script
    assert 'curl -fsS "${web_base}/radar" >/dev/null 2>&1' in script
    assert 'curl -fsS "${web_base}/deployment.json" >/dev/null 2>&1' in script


def test_deploy_script_prepares_public_dir_before_writing_deployment_manifest() -> None:
    script = (Path(__file__).resolve().parents[4] / "infra/deploy/deploy-local.sh").read_text(
        encoding="utf-8"
    )

    public_dir_index = script.index('"$APP_DIR/apps/web/public"')
    manifest_index = script.index("node scripts/deployment-fingerprint.mjs --write --output apps/web/public/deployment.json")
    assert public_dir_index < manifest_index
