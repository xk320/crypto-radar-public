import os
import subprocess
from collections.abc import Iterator
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session, sessionmaker

from app.api.scans import get_scan_service
from app.core.database import get_db
from app.main import app
from app.models import Analysis, EvidenceItem, Opportunity, ScanObservation, ScanRun, Score, ScoreComponent
from app.services.scan_service import CompositeScanRepository, ScanService, SqlAlchemyScanRepository, scan_repository


REQUIRED_TEST_ENV = {
    "TEST_MYSQL_HOST",
    "TEST_MYSQL_DATABASE",
    "TEST_MYSQL_APP_USER",
    "TEST_MYSQL_APP_PASSWORD",
    "TEST_MYSQL_MIGRATION_USER",
    "TEST_MYSQL_MIGRATION_PASSWORD",
}
API_ROOT = Path(__file__).resolve().parents[2]


def _configured_mysql_env() -> dict[str, str]:
    missing = sorted(name for name in REQUIRED_TEST_ENV if not os.environ.get(name))
    if missing:
        pytest.skip(
            "TEST_MYSQL_* database is not configured; scan e2e MySQL verification must be rerun "
            f"with these variables: {', '.join(missing)}"
        )

    database = os.environ["TEST_MYSQL_DATABASE"]
    normalized_database = database.lower()
    if normalized_database == "crypto_radar" or not (
        normalized_database.startswith("test_") or normalized_database.endswith("_test")
    ):
        pytest.skip("Refusing mutable scan e2e test outside a clearly named test database.")

    return {
        "MYSQL_HOST": os.environ["TEST_MYSQL_HOST"],
        "MYSQL_PORT": os.environ.get("TEST_MYSQL_PORT", "3306"),
        "MYSQL_DATABASE": database,
        "MYSQL_USER": os.environ["TEST_MYSQL_APP_USER"],
        "MYSQL_PASSWORD": os.environ["TEST_MYSQL_APP_PASSWORD"],
        "MYSQL_MIGRATION_USER": os.environ["TEST_MYSQL_MIGRATION_USER"],
        "MYSQL_MIGRATION_PASSWORD": os.environ["TEST_MYSQL_MIGRATION_PASSWORD"],
    }


def _mysql_url(env: dict[str, str], *, user_key: str, password_key: str) -> str:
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
    mysql_env = _configured_mysql_env()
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

    engine = create_engine(_mysql_url(mysql_env, user_key="MYSQL_USER", password_key="MYSQL_PASSWORD"))
    SessionLocal = sessionmaker(bind=engine)
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def test_manual_scan_api_writes_mysql_pipeline_and_public_api_reads_result(mysql_session: Session) -> None:
    scan_repository.clear()
    service = ScanService(
        repository=CompositeScanRepository(
            primary=SqlAlchemyScanRepository(mysql_session),
            mirror=scan_repository,
        )
    )
    app.dependency_overrides[get_scan_service] = lambda: service
    client = TestClient(app)
    query_text = f"Task6 MySQL {uuid4().hex[:8]}"
    try:
        response = client.post(
            "/api/scans/manual",
            json={
                "query_text": query_text,
                "entry_url": "https://example.invalid/task6",
                "sources": ["website", "github"],
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    scan_run_id = response.json()["scan_run_id"]
    assert response.json()["status"] == "completed"

    assert mysql_session.get(ScanRun, scan_run_id).status == "completed"
    observation_ids = list(
        mysql_session.scalars(select(ScanObservation.id).where(ScanObservation.scan_run_id == scan_run_id))
    )
    assert observation_ids
    assert _count(mysql_session, EvidenceItem, EvidenceItem.scan_observation_id.in_(observation_ids)) >= 1
    assert _count(mysql_session, Analysis, Analysis.scan_run_id == scan_run_id) == 1
    score_ids = list(mysql_session.scalars(select(Score.id).where(Score.scan_run_id == scan_run_id)))
    assert len(score_ids) == 1
    assert _count(mysql_session, ScoreComponent, ScoreComponent.score_id.in_(score_ids)) >= 1
    assert _count(mysql_session, Opportunity, Opportunity.scan_run_id == scan_run_id) >= 1

    app.dependency_overrides[get_db] = _override_db(mysql_session)
    try:
        projects_response = client.get("/api/projects")
        opportunities_response = client.get("/api/opportunities")
    finally:
        app.dependency_overrides.clear()

    assert projects_response.status_code == 200
    assert opportunities_response.status_code == 200
    assert all(item["canonical_name"] != query_text for item in projects_response.json()["items"])
    assert all(item["project_name"] != query_text for item in opportunities_response.json()["items"])


def _count(session: Session, model, where_clause) -> int:
    return session.scalar(select(func.count()).select_from(model).where(where_clause)) or 0


def _override_db(session: Session):
    def override():
        yield session

    return override
