import pytest
import subprocess
from pathlib import Path

from app.core.config import Settings


ROOT_DIR = Path(__file__).resolve().parents[4]


def _set_mysql_env(monkeypatch: pytest.MonkeyPatch) -> None:
    values = {
        "MYSQL_HOST": "database.internal",
        "MYSQL_PORT": "3307",
        "MYSQL_DATABASE": "crypto_radar_test",
        "MYSQL_USER": "crypto_radar_app",
        "MYSQL_PASSWORD": "runtime-secret",
        "MYSQL_MIGRATION_USER": "crypto_radar_migrator",
        "MYSQL_MIGRATION_PASSWORD": "migration-secret",
    }
    for key, value in values.items():
        monkeypatch.setenv(key, value)


def test_database_urls_use_dedicated_runtime_and_migration_users(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _set_mysql_env(monkeypatch)

    settings = Settings(_env_file=None)

    assert settings.runtime_database_url.startswith(
        "mysql+pymysql://crypto_radar_app:runtime-secret@database.internal:3307/crypto_radar_test"
    )
    assert settings.migration_database_url.startswith(
        "mysql+pymysql://crypto_radar_migrator:migration-secret@database.internal:3307/crypto_radar_test"
    )
    assert "root" not in settings.runtime_database_url
    assert "root" not in settings.migration_database_url


def test_mysql_defaults_keep_host_and_database_but_not_passwords(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("MYSQL_USER", "crypto_radar_app")
    monkeypatch.setenv("MYSQL_MIGRATION_USER", "crypto_radar_migrator")
    monkeypatch.delenv("MYSQL_PASSWORD", raising=False)
    monkeypatch.delenv("MYSQL_MIGRATION_PASSWORD", raising=False)

    settings = Settings(_env_file=None)

    assert settings.mysql_host == "YOUR_SERVER_IP"
    assert settings.mysql_database == "crypto_radar"
    with pytest.raises(ValueError, match="MYSQL_PASSWORD"):
        _ = settings.runtime_database_url
    with pytest.raises(ValueError, match="MYSQL_MIGRATION_PASSWORD"):
        _ = settings.migration_database_url


@pytest.mark.parametrize(
    ("env_name", "url_property"),
    [
        ("MYSQL_USER", "runtime_database_url"),
        ("MYSQL_MIGRATION_USER", "migration_database_url"),
    ],
)
def test_database_urls_reject_root_users(
    monkeypatch: pytest.MonkeyPatch, env_name: str, url_property: str
) -> None:
    _set_mysql_env(monkeypatch)
    monkeypatch.setenv(env_name, "root")

    settings = Settings(_env_file=None)

    with pytest.raises(ValueError, match="root"):
        getattr(settings, url_property)


def test_database_module_import_does_not_require_passwords(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("MYSQL_PASSWORD", raising=False)
    monkeypatch.delenv("MYSQL_MIGRATION_PASSWORD", raising=False)

    import app.core.database as database

    assert database.SessionLocal is not None


@pytest.mark.parametrize(
    ("extra_env", "expected_message"),
    [
        ({"APP_HOST": "192.168.31.%", "APP_PASSWORD": "app", "MIGRATOR_PASSWORD": "mig"}, "wildcard %"),
        ({"APP_HOST": "192.168.31._", "APP_PASSWORD": "app", "MIGRATOR_PASSWORD": "mig"}, "wildcard _"),
        ({"APP_HOST": "YOUR_SERVER_IP", "APP_USER": "root", "APP_PASSWORD": "app", "MIGRATOR_PASSWORD": "mig"}, "APP_USER"),
        ({"APP_HOST": "YOUR_SERVER_IP", "MIGRATOR_USER": "root", "APP_PASSWORD": "app", "MIGRATOR_PASSWORD": "mig"}, "MIGRATOR_USER"),
    ],
)
def test_render_init_sql_rejects_unsafe_identity_values(
    extra_env: dict[str, str], expected_message: str
) -> None:
    result = subprocess.run(
        ["bash", str(ROOT_DIR / "infra/mysql/render-init-sql.sh")],
        env=extra_env,
        text=True,
        capture_output=True,
        check=False,
    )

    assert result.returncode == 1
    assert expected_message in result.stderr


def test_render_init_sql_uses_required_collation_and_limited_migrator_grants() -> None:
    result = subprocess.run(
        ["bash", str(ROOT_DIR / "infra/mysql/render-init-sql.sh")],
        env={
            "APP_HOST": "YOUR_SERVER_IP",
            "APP_PASSWORD": "app-secret",
            "MIGRATOR_PASSWORD": "migration-secret",
        },
        text=True,
        capture_output=True,
        check=True,
    )

    assert "utf8mb4_0900_ai_ci" in result.stdout
    assert "GRANT ALL PRIVILEGES" not in result.stdout
    assert "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES" in result.stdout
    assert "${" not in result.stdout
