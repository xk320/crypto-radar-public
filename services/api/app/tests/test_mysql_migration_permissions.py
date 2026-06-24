import os
import subprocess
from collections.abc import Mapping
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.engine import URL


REQUIRED_TEST_ENV = {
    "TEST_MYSQL_HOST",
    "TEST_MYSQL_DATABASE",
    "TEST_MYSQL_APP_USER",
    "TEST_MYSQL_APP_PASSWORD",
    "TEST_MYSQL_MIGRATION_USER",
    "TEST_MYSQL_MIGRATION_PASSWORD",
}


def _configured_mysql_env() -> dict[str, str]:
    missing = sorted(name for name in REQUIRED_TEST_ENV if not os.environ.get(name))
    if missing:
        pytest.skip(
            "TEST_MYSQL_* database is not configured; server verification must be rerun "
            f"with these variables: {', '.join(missing)}"
        )

    database = os.environ["TEST_MYSQL_DATABASE"]
    allow_mutation = os.environ.get("TEST_MYSQL_ALLOW_MUTATION") == "1"
    normalized_database = database.lower()
    is_test_database = normalized_database.startswith("test_") or normalized_database.endswith("_test")
    if not is_test_database and not allow_mutation:
        pytest.skip(
            "Refusing mutable MySQL migration test against a database name that is not clearly a test database. "
            "Use a test_*/ *_test database, or set TEST_MYSQL_ALLOW_MUTATION=1 for an isolated throwaway database."
        )
    if normalized_database == "crypto_radar":
        pytest.skip("Refusing to run mutable migration permission test against the default production database name.")

    return {
        "MYSQL_HOST": os.environ["TEST_MYSQL_HOST"],
        "MYSQL_PORT": os.environ.get("TEST_MYSQL_PORT", "3306"),
        "MYSQL_DATABASE": database,
        "MYSQL_USER": os.environ["TEST_MYSQL_APP_USER"],
        "MYSQL_PASSWORD": os.environ["TEST_MYSQL_APP_PASSWORD"],
        "MYSQL_MIGRATION_USER": os.environ["TEST_MYSQL_MIGRATION_USER"],
        "MYSQL_MIGRATION_PASSWORD": os.environ["TEST_MYSQL_MIGRATION_PASSWORD"],
    }


def _mysql_url(env: Mapping[str, str], *, user_key: str, password_key: str) -> str:
    return URL.create(
        "mysql+pymysql",
        username=env[user_key],
        password=env[password_key],
        host=env["MYSQL_HOST"],
        port=int(env["MYSQL_PORT"]),
        database=env["MYSQL_DATABASE"],
    ).render_as_string(hide_password=False)


def _run_alembic(command_env: Mapping[str, str], *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["python3", "-m", "alembic", *args],
        env=command_env,
        text=True,
        capture_output=True,
        check=False,
    )


PERMISSION_DENIED_ERROR_CODES = {1044, 1142, 1227}


def _assert_mysql_statement_is_denied(connection, statement: str) -> None:
    with pytest.raises(DBAPIError) as exc_info:
        connection.execute(text(statement))
    connection.rollback()
    error_code = getattr(exc_info.value.orig, "args", [None])[0]
    assert error_code in PERMISSION_DENIED_ERROR_CODES


def test_migrator_upgrades_schema_and_app_user_is_dml_only() -> None:
    mysql_env = _configured_mysql_env()
    command_env = os.environ.copy()
    command_env.update(mysql_env)

    before_current = _run_alembic(command_env, "current")
    assert before_current.returncode == 0, before_current.stderr

    upgrade = _run_alembic(command_env, "upgrade", "head")

    assert upgrade.returncode == 0, upgrade.stderr

    after_current = _run_alembic(command_env, "current")
    assert after_current.returncode == 0, after_current.stderr
    assert "0001_initial_schema" in after_current.stdout

    app_engine = create_engine(
        _mysql_url(mysql_env, user_key="MYSQL_USER", password_key="MYSQL_PASSWORD"),
        pool_pre_ping=True,
    )
    migrator_engine = create_engine(
        _mysql_url(mysql_env, user_key="MYSQL_MIGRATION_USER", password_key="MYSQL_MIGRATION_PASSWORD"),
        pool_pre_ping=True,
    )

    slug = f"perm-{uuid4().hex}"
    create_blocked_table = f"app_user_create_should_fail_{uuid4().hex}"
    privilege_probe_table = f"app_user_privilege_probe_{uuid4().hex}"
    with app_engine.begin() as connection:
        connection.execute(
            text("INSERT INTO projects (slug, canonical_name) VALUES (:slug, :name)"),
            {"slug": slug, "name": "Permission probe"},
        )
        connection.execute(
            text("UPDATE projects SET canonical_name = :name WHERE slug = :slug"),
            {"slug": slug, "name": "Permission probe updated"},
        )
        row = connection.execute(text("SELECT canonical_name FROM projects WHERE slug = :slug"), {"slug": slug}).one()
        assert row[0] == "Permission probe updated"
        connection.execute(text("DELETE FROM projects WHERE slug = :slug"), {"slug": slug})

    with migrator_engine.begin() as connection:
        connection.execute(text(f"CREATE TABLE {privilege_probe_table}(id int PRIMARY KEY)"))

    with app_engine.connect() as connection:
        _assert_mysql_statement_is_denied(connection, f"CREATE TABLE {create_blocked_table}(id int)")
        _assert_mysql_statement_is_denied(connection, f"ALTER TABLE {privilege_probe_table} ADD COLUMN should_fail int")
        _assert_mysql_statement_is_denied(connection, f"DROP TABLE {privilege_probe_table}")
