import os
import subprocess
from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session, sessionmaker


REQUIRED_TEST_ENV = {
    "TEST_MYSQL_HOST",
    "TEST_MYSQL_DATABASE",
    "TEST_MYSQL_APP_USER",
    "TEST_MYSQL_APP_PASSWORD",
    "TEST_MYSQL_MIGRATION_USER",
    "TEST_MYSQL_MIGRATION_PASSWORD",
}
API_ROOT = Path(__file__).resolve().parents[2]


def configured_mysql_env() -> dict[str, str]:
    missing = sorted(name for name in REQUIRED_TEST_ENV if not os.environ.get(name))
    if missing:
        pytest.skip(f"TEST_MYSQL_* database is not configured: {', '.join(missing)}")

    database = os.environ["TEST_MYSQL_DATABASE"]
    normalized_database = database.lower()
    if normalized_database == "crypto_radar" or not (
        normalized_database.startswith("test_") or normalized_database.endswith("_test")
    ):
        pytest.skip("Refusing mutable MySQL test outside a clearly named test database.")

    return {
        "MYSQL_HOST": os.environ["TEST_MYSQL_HOST"],
        "MYSQL_PORT": os.environ.get("TEST_MYSQL_PORT", "3306"),
        "MYSQL_DATABASE": database,
        "MYSQL_USER": os.environ["TEST_MYSQL_APP_USER"],
        "MYSQL_PASSWORD": os.environ["TEST_MYSQL_APP_PASSWORD"],
        "MYSQL_MIGRATION_USER": os.environ["TEST_MYSQL_MIGRATION_USER"],
        "MYSQL_MIGRATION_PASSWORD": os.environ["TEST_MYSQL_MIGRATION_PASSWORD"],
    }


def mysql_url(env: dict[str, str], *, user_key: str, password_key: str) -> str:
    return URL.create(
        "mysql+pymysql",
        username=env[user_key],
        password=env[password_key],
        host=env["MYSQL_HOST"],
        port=int(env["MYSQL_PORT"]),
        database=env["MYSQL_DATABASE"],
    ).render_as_string(hide_password=False)


@pytest.fixture()
def mysql_session() -> Iterator[Session]:
    mysql_env = configured_mysql_env()
    command_env = os.environ.copy()
    command_env.update(mysql_env)
    upgrade = subprocess.run(
        ["python3", "-m", "alembic", "upgrade", "head"],
        cwd=API_ROOT,
        env=command_env,
        text=True,
        capture_output=True,
        check=False,
    )
    assert upgrade.returncode == 0, upgrade.stderr

    engine = create_engine(mysql_url(mysql_env, user_key="MYSQL_USER", password_key="MYSQL_PASSWORD"))
    SessionLocal = sessionmaker(bind=engine)
    session = SessionLocal()
    try:
        yield session
    finally:
        session.rollback()
        session.close()
        engine.dispose()
