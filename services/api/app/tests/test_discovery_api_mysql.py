import hashlib
import json
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.discovery import get_ai_verifier
from app.api.projects import get_project_service
from app.core.config import settings
from app.core.database import get_db
from app.main import app
from app.models import Analysis, EvidenceItem, Project, ProjectCandidate
from app.services.discovery_service import DiscoveryEvidence, EvidenceBasedAiVerifier, EvidenceSourceCheck
from app.tests.mysql_fixtures import mysql_session


def test_discovery_candidates_api_writes_mysql_and_projects_api_reads_result(
    mysql_session: Session,
    monkeypatch,
) -> None:
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    app.dependency_overrides[get_db] = _override_db(mysql_session)
    app.dependency_overrides[get_ai_verifier] = lambda: EvidenceBasedAiVerifier(
        evidence_source_verifier=StaticEvidenceSourceVerifier()
    )
    app.dependency_overrides.pop(get_project_service, None)
    client = TestClient(app)
    candidate = _verified_payload(f"Api Project {uuid4().hex[:8]}")
    try:
        response = client.post(
            "/api/discovery/candidates",
            headers={"X-Discovery-Ingest-Token": "test-token"},
            json={"candidates": [candidate]},
        )
        projects_response = client.get("/api/projects")
        slug = candidate["name"].lower().replace(" ", "-")
        scores_response = client.get(f"/api/projects/{slug}/scores")
        analysis_response = client.get(f"/api/projects/{slug}/analysis")
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200, response.text
    assert response.json()["accepted_count"] == 1
    assert response.json()["decisions"][0]["project_id"] is not None
    assert response.json()["decisions"][0]["analysis_id"] is not None
    assert any(item["canonical_name"] == candidate["name"] for item in projects_response.json()["items"])
    assert scores_response.status_code == 200
    assert scores_response.json()["total"] >= 4
    assert analysis_response.status_code == 200
    assert analysis_response.json() == scores_response.json()
    project_id = mysql_session.scalar(select(Project.id).where(Project.canonical_name == candidate["name"]))
    candidate_id = mysql_session.scalar(
        select(ProjectCandidate.id).where(ProjectCandidate.raw_name == candidate["name"])
    )
    assert project_id is not None
    assert candidate_id is not None
    assert _count(mysql_session, EvidenceItem, EvidenceItem.project_id == project_id) >= 2
    assert _count(mysql_session, Analysis, Analysis.project_id == project_id) == 1
    assert _count(mysql_session, Analysis, Analysis.candidate_id == candidate_id) == 1
    project = mysql_session.get(Project, project_id)
    assert project is not None
    audit = mysql_session.get(Analysis, project.verification_audit_id)
    assert audit is not None
    assert audit.project_id == project_id
    assert audit.candidate_id == candidate_id


def test_discovery_candidates_api_rejects_x_only_and_records_candidate_audit(
    mysql_session: Session,
    monkeypatch,
) -> None:
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    app.dependency_overrides[get_db] = _override_db(mysql_session)
    client = TestClient(app)
    candidate = _verified_payload(f"X Only {uuid4().hex[:8]}")
    candidate["evidence"] = [candidate["evidence"][0]]
    candidate["verification_audit"]["input_hash"] = _input_hash(candidate)
    try:
        response = client.post(
            "/api/discovery/candidates",
            headers={"X-Discovery-Ingest-Token": "test-token"},
            json={"candidates": [candidate]},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200, response.text
    assert response.json()["accepted_count"] == 0
    assert response.json()["rejected_count"] == 1
    assert response.json()["decisions"][0]["rejection_rule_id"] == "x_only"
    assert response.json()["decisions"][0]["candidate_id"] is not None
    assert response.json()["decisions"][0]["analysis_id"] is not None
    assert mysql_session.scalar(select(Project.id).where(Project.canonical_name == candidate["name"])) is None
    assert _count(mysql_session, Analysis, Analysis.candidate_id.is_not(None)) >= 1


def test_discovery_candidates_api_rejects_fake_non_x_url_by_default(
    mysql_session: Session,
    monkeypatch,
) -> None:
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    app.dependency_overrides[get_db] = _override_db(mysql_session)
    client = TestClient(app)
    candidate = _verified_payload(f"Fake Url {uuid4().hex[:8]}")
    try:
        response = client.post(
            "/api/discovery/candidates",
            headers={"X-Discovery-Ingest-Token": "test-token"},
            json={"candidates": [candidate]},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200, response.text
    assert response.json()["accepted_count"] == 0
    assert response.json()["decisions"][0]["rejection_rule_id"] == "source_verification_failed"
    assert mysql_session.scalar(select(Project.id).where(Project.canonical_name == candidate["name"])) is None


def test_discovery_candidates_api_rejects_missing_local_ai_contract(
    mysql_session: Session,
    monkeypatch,
) -> None:
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    app.dependency_overrides[get_db] = _override_db(mysql_session)
    candidate = _verified_payload(f"Missing Contract {uuid4().hex[:8]}")
    candidate.pop("verification_audit")
    try:
        response = TestClient(app).post(
            "/api/discovery/candidates",
            headers={"X-Discovery-Ingest-Token": "test-token"},
            json={"candidates": [candidate]},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 422
    assert "本地 AI/智能体核验审计" in response.text


def test_candidate_review_results_api_marks_pending_candidate_unverified(
    mysql_session: Session,
    monkeypatch,
) -> None:
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    app.dependency_overrides[get_db] = _override_db(mysql_session)
    client = TestClient(app)
    raw_candidate = _raw_candidate_payload(f"Review Pending {uuid4().hex[:8]}")
    try:
        ingest_response = client.post(
            "/api/discovery/raw-candidates",
            headers={"X-Discovery-Ingest-Token": "test-token"},
            json={"candidates": [raw_candidate]},
        )
        candidate_id = ingest_response.json()["candidates"][0]["candidate_id"]
        response = client.post(
            "/api/discovery/candidate-review-results",
            headers={"X-Discovery-Ingest-Token": "test-token"},
            json={
                "results": [
                    {
                        "candidate_id": candidate_id,
                        "run_id": "review-run-1",
                        "status": "unverified",
                        "reason": "公开来源无法回读，暂不能核验。",
                        "evidence_urls": ["https://example.invalid/review"],
                        "reviewed_by": "codex-reviewer",
                        "reviewed_at": "2026-06-24T12:00:00Z",
                        "decision_json": {"decision": "unverified", "missing": ["public_source"]},
                    }
                ]
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert ingest_response.status_code == 200, ingest_response.text
    assert response.status_code == 200, response.text
    assert response.json()["updated_count"] == 1
    assert response.json()["skipped_count"] == 0
    row = mysql_session.get(ProjectCandidate, candidate_id)
    assert row is not None
    mysql_session.refresh(row)
    assert row.project_id is None
    assert row.decision_status == "unverified"
    assert row.reason == "公开来源无法回读，暂不能核验。"
    assert row.metadata_json["review_result"]["reviewed_by"] == "codex-reviewer"
    analysis = mysql_session.scalar(
        select(Analysis).where(
            Analysis.candidate_id == candidate_id,
            Analysis.analysis_type == "candidate_review_result",
        )
    )
    assert analysis is not None
    assert analysis.project_id is None
    assert analysis.result_json["status"] == "unverified"


def test_candidate_review_results_api_does_not_overwrite_verified_project_candidate(
    mysql_session: Session,
    monkeypatch,
) -> None:
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    app.dependency_overrides[get_db] = _override_db(mysql_session)
    client = TestClient(app)
    raw_candidate = _raw_candidate_payload(f"Review Linked {uuid4().hex[:8]}")
    try:
        ingest_response = client.post(
            "/api/discovery/raw-candidates",
            headers={"X-Discovery-Ingest-Token": "test-token"},
            json={"candidates": [raw_candidate]},
        )
        candidate_id = ingest_response.json()["candidates"][0]["candidate_id"]
        project = Project(
            slug=f"review-linked-{uuid4().hex[:8]}",
            canonical_name=raw_candidate["name"],
            verification_status="verified",
        )
        mysql_session.add(project)
        mysql_session.flush()
        row = mysql_session.get(ProjectCandidate, candidate_id)
        assert row is not None
        row.project_id = project.id
        row.decision_status = "verified"
        row.reason = "已核验并关联项目。"
        mysql_session.commit()

        response = client.post(
            "/api/discovery/candidate-review-results",
            headers={"X-Discovery-Ingest-Token": "test-token"},
            json={
                "results": [
                    {
                        "candidate_id": candidate_id,
                        "run_id": "review-run-2",
                        "status": "rejected",
                        "reason": "后续复核失败，不应覆盖已关联项目。",
                        "evidence_urls": ["https://example.invalid/rejected"],
                        "reviewed_by": "codex-reviewer",
                        "reviewed_at": "2026-06-24T12:05:00Z",
                        "decision_json": {"decision": "rejected"},
                    }
                ]
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert ingest_response.status_code == 200, ingest_response.text
    assert response.status_code == 200, response.text
    assert response.json()["updated_count"] == 0
    assert response.json()["skipped_count"] == 1
    mysql_session.expire_all()
    row = mysql_session.get(ProjectCandidate, candidate_id)
    assert row is not None
    assert row.project_id == project.id
    assert row.decision_status == "verified"
    assert row.reason == "已核验并关联项目。"


def test_candidate_review_results_api_requires_ingest_token(
    mysql_session: Session,
    monkeypatch,
) -> None:
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    app.dependency_overrides[get_db] = _override_db(mysql_session)
    try:
        response = TestClient(app).post(
            "/api/discovery/candidate-review-results",
            json={
                "results": [
                    {
                        "candidate_id": 1,
                        "run_id": "review-run-3",
                        "status": "unverified",
                        "reason": "missing token",
                        "evidence_urls": [],
                        "reviewed_by": "codex-reviewer",
                        "reviewed_at": "2026-06-24T12:10:00Z",
                        "decision_json": {"decision": "unverified"},
                    }
                ]
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 401
    assert "discovery ingest token" in response.text


def _verified_payload(name: str) -> dict:
    run_id = "20260622T120000Z"
    payload = {
        "name": name,
        "source": "local_verified_discovery",
        "run_id": run_id,
        "idempotency_key": f"{name.lower().replace(' ', '-')}-{run_id}",
        "verification_method": "local_agent_cross_source_review",
        "evidence": [
            {
                "source_url": "https://x.com/example/status/1",
                "quote_text": "X post mentions this project.",
                "source_type": "x",
                "supports_fact": "project_exists",
                "access_status": "accessible",
                "claim": "X 帖子提到项目。",
                "captured_at": "2026-06-22T12:00:00Z",
            },
            {
                "source_url": f"https://docs.example.invalid/{name.lower().replace(' ', '-')}",
                "quote_text": "Official docs confirm the project exists.",
                "source_type": "official_docs",
                "supports_fact": "project_exists",
                "access_status": "accessible",
                "claim": "官方文档确认项目存在。",
                "captured_at": "2026-06-22T12:00:00Z",
            },
            {
                "source_url": f"https://docs.example.invalid/{name.lower().replace(' ', '-')}/mainnet",
                "quote_text": "Mainnet is live.",
                "source_type": "official_docs",
                "supports_fact": "mainnet_status",
                "access_status": "accessible",
                "claim": "官方文档确认主网已上线。",
                "captured_at": "2026-06-22T12:00:00Z",
            },
            {
                "source_url": f"https://docs.example.invalid/{name.lower().replace(' ', '-')}/network",
                "quote_text": "Chain ID is 4326.",
                "source_type": "official_docs",
                "supports_fact": "network_params",
                "access_status": "accessible",
                "claim": "官方文档确认网络参数。",
                "captured_at": "2026-06-22T12:00:00Z",
            },
            {
                "source_url": f"https://docs.example.invalid/{name.lower().replace(' ', '-')}/risk",
                "quote_text": "RPC endpoints are rate limited.",
                "source_type": "official_docs",
                "supports_fact": "risk_assessment",
                "access_status": "accessible",
                "claim": "官方文档提示 RPC 限流风险。",
                "captured_at": "2026-06-22T12:00:00Z",
            },
        ],
    }
    payload["verification_audit"] = {
        "provider": "codex_agent",
        "model": "gpt-5",
        "started_at": "2026-06-22T12:00:00Z",
        "completed_at": "2026-06-22T12:00:10Z",
        "input_hash": _input_hash(payload),
        "decision_json": {
            "decision": "verified",
            "lifecycle_stage": "mainnet",
            "primary_chain": "Ethereum L2",
            "risk_level": "medium",
            "current_score": 72,
            "score_status": "scored",
            "tracking_decision": "watch",
            "risk_flags": ["rpc_rate_limited"],
            "reason": "cross-source verified",
        },
        "degradation_status": "none",
        "run_id": run_id,
    }
    return payload


def _raw_candidate_payload(name: str) -> dict:
    return {
        "name": name,
        "source": "local_raw_discovery",
        "run_id": "raw-review-run",
        "idempotency_key": f"{name.lower().replace(' ', '-')}-raw-review-run",
        "evidence": [
            {
                "source_url": f"https://example.invalid/{name.lower().replace(' ', '-')}",
                "quote_text": "Candidate mention requires review.",
                "source_type": "community",
                "supports_fact": "candidate_project",
                "access_status": "candidate_only",
                "claim": "候选项目线索待核验。",
                "captured_at": "2026-06-24T11:00:00Z",
            }
        ],
        "metadata": {"source_batch": "candidate_review_test"},
    }


def _input_hash(candidate: dict) -> str:
    payload = {
        "name": candidate["name"],
        "source": candidate["source"],
        "run_id": candidate["run_id"],
        "idempotency_key": candidate["idempotency_key"],
        "verification_method": candidate["verification_method"],
        "evidence": candidate["evidence"],
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def _override_db(session: Session):
    def override():
        yield session

    return override


class StaticEvidenceSourceVerifier:
    def verify(self, evidence: DiscoveryEvidence) -> EvidenceSourceCheck:
        return EvidenceSourceCheck(status="verified", reason="测试注入的已复核来源。", content_hash="c" * 64)


def _count(session: Session, model, where_clause) -> int:
    return session.scalar(select(func.count()).select_from(model).where(where_clause)) or 0
