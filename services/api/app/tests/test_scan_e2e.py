from fastapi.testclient import TestClient

from app.api.opportunities import get_opportunity_project_service
from app.api.projects import get_project_service
from app.main import app
from app.services.project_service import project_service
from app.services.scan_service import scan_repository


def test_manual_scan_api_writes_pipeline_but_does_not_publish_unverified_results() -> None:
    scan_repository.clear()
    client = TestClient(app)

    response = client.post(
        "/api/scans/manual",
        json={
            "query_text": "Monad",
            "entry_url": "https://x.com/monad_xyz",
            "sources": ["website", "github", "coingecko"],
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert set(payload) == {"scan_run_id", "status"}
    assert payload["scan_run_id"] == 1
    assert payload["status"] == "completed"
    assert len(scan_repository.scan_runs) == 1
    assert len(scan_repository.scan_observations) >= 1
    assert len(scan_repository.evidence_items) >= 1
    assert len(scan_repository.analyses) == 1
    assert len(scan_repository.scores) == 1
    assert scan_repository.score_components
    assert scan_repository.opportunities

    app.dependency_overrides[get_project_service] = lambda: project_service
    app.dependency_overrides[get_opportunity_project_service] = lambda: project_service
    try:
        projects_response = client.get("/api/projects")
        detail_response = client.get("/api/projects/monad")
        opportunities_response = client.get("/api/opportunities")
        evidence_response = client.get("/api/projects/monad/evidence")
        scores_response = client.get("/api/projects/monad/scores")
    finally:
        app.dependency_overrides.clear()

    assert projects_response.status_code == 200
    assert projects_response.json()["items"] == []
    assert detail_response.status_code == 404
    assert opportunities_response.status_code == 200
    assert opportunities_response.json()["items"] == []
    assert evidence_response.status_code == 404
    assert scores_response.status_code == 404
