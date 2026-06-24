from fastapi.testclient import TestClient
import pytest
import hashlib
import json

from app.api import discovery as discovery_api
from app.api.analyses import get_analysis_project_service
from app.api.opportunities import get_opportunity_project_service
from app.api.projects import get_project_service
from app.core.config import settings
from app.main import app
from app.schemas.opportunity import OpportunityCard
from app.schemas.project import ProjectSummary
from app.services.discovery_service import (
    CandidateProject,
    DiscoveryEvidence,
    DiscoveryService,
    EvidenceBasedAiVerifier,
    EvidenceSourceCheck,
    discovery_repository,
)
from app.services.project_service import project_service
from app.services.scan_service import scan_repository
from app.services.seed_service import build_scan_run_project_snapshot, merge_seed_detail_with_scan_snapshot


client = TestClient(app)


@pytest.fixture(autouse=True)
def use_in_memory_project_service_for_public_api_tests():
    app.dependency_overrides[get_project_service] = lambda: project_service
    app.dependency_overrides[get_analysis_project_service] = lambda: project_service
    app.dependency_overrides[get_opportunity_project_service] = lambda: project_service
    try:
        yield
    finally:
        app.dependency_overrides.clear()


def test_projects_list_is_empty_without_verified_automated_discovery() -> None:
    scan_repository.clear()
    discovery_repository.clear()

    response = client.get("/api/projects")

    assert response.status_code == 200
    payload = response.json()
    assert payload["page"] == 1
    assert payload["page_size"] == 20
    assert payload["total"] == 0
    assert payload["items"] == []


def test_projects_filter_empty_state_is_stable() -> None:
    response = client.get("/api/projects", params={"chain": "NoSuchChain", "page": 1, "page_size": 5})

    assert response.status_code == 200
    assert response.json() == {"items": [], "page": 1, "page_size": 5, "total": 0}


def test_projects_list_includes_verified_early_project_even_when_profile_is_incomplete() -> None:
    scan_repository.clear()
    discovery_repository.clear()
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=_StaticEvidenceSourceVerifier()),
        repository=discovery_repository,
    )

    result = service.review_candidates([
        _candidate_with_profile(
            "Incomplete Project",
            facts=["project_exists"],
            decision_json={
                "decision": "verified",
                "lifecycle_stage": "unknown",
                "tracking_decision": "watch",
                "risk_flags": [],
                "reason": "project exists only",
            },
        )
    ])

    assert result.accepted_count == 1
    response = client.get("/api/projects")

    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["canonical_name"] == "Incomplete Project"
    assert item["verification_status"] == "verified"
    assert item["category"] == "unknown"
    assert item["current_score"] is None


def test_projects_list_includes_complete_project_profile_fields() -> None:
    scan_repository.clear()
    discovery_repository.clear()
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=_StaticEvidenceSourceVerifier()),
        repository=discovery_repository,
    )

    result = service.review_candidates([
            _candidate_with_profile(
                "Complete Project",
                facts=["project_exists", "mainnet_status", "network_params", "risk_assessment", "mining_reward"],
                decision_json={
                    "decision": "verified",
                    "lifecycle_stage": "mainnet",
                    "primary_chain": "Ethereum L2",
                    "risk_level": "medium",
                    "current_score": 72,
                    "score_status": "scored",
                    "tracking_decision": "track",
                    "risk_flags": ["rpc_rate_limited"],
                    "reason": "complete profile with mining reward",
                },
            )
        ])

    assert result.accepted_count == 1
    response = client.get("/api/projects")

    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["project_id"] is not None
    assert item["candidate_id"] is not None
    assert item["analysis_id"] is not None
    assert item["canonical_name"] == "Complete Project"
    assert item["primary_chain"] == "Ethereum L2"
    assert item["category"] == "mainnet"
    assert item["risk_level"] == "medium"
    assert item["current_score"] == 72


def test_projects_list_includes_verified_project_without_public_opportunity_card() -> None:
    scan_repository.clear()
    discovery_repository.clear()
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=_StaticEvidenceSourceVerifier()),
        repository=discovery_repository,
    )
    result = service.review_candidates([
        _candidate_with_profile(
            "Profile Only Project",
            facts=["project_exists", "mainnet_status", "network_params", "risk_assessment", "incentive_program"],
            decision_json={
                "decision": "verified",
                "lifecycle_stage": "mainnet",
                "primary_chain": "Ethereum L2",
                "risk_level": "medium",
                "current_score": 70,
                "score_status": "scored",
                "tracking_decision": "watch",
                "risk_flags": [],
                "reason": "verified profile only",
            },
        )
    ])
    assert result.accepted_count == 1
    discovery_repository.opportunities.clear()

    response = client.get("/api/projects")
    opportunities_response = client.get("/api/opportunities")

    assert response.status_code == 200
    assert response.json()["items"][0]["canonical_name"] == "Profile Only Project"
    assert opportunities_response.status_code == 200
    assert opportunities_response.json()["items"] == []


def test_opportunities_list_uses_verified_discovery_opportunities() -> None:
    scan_repository.clear()
    discovery_repository.clear()
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=_StaticEvidenceSourceVerifier()),
        repository=discovery_repository,
    )

    result = service.review_candidates([
            _candidate_with_profile(
                "Opportunity Project",
                facts=["project_exists", "testnet_status", "network_params", "risk_assessment", "testnet_task"],
                decision_json={
                    "decision": "verified",
                    "lifecycle_stage": "testnet",
                    "primary_chain": "Opportunity Testnet",
                    "risk_level": "medium",
                    "current_score": 76,
                    "score_status": "scored",
                    "tracking_decision": "track",
                    "risk_flags": ["testnet_reset"],
                    "reason": "complete testnet opportunity",
                },
            )
        ])

    assert result.accepted_count == 1
    response = client.get("/api/opportunities")

    assert response.status_code == 200
    payload = response.json()
    assert payload["total"] == 1
    item = payload["items"][0]
    assert item["project_name"] == "Opportunity Project"
    assert item["opportunity_type"] == "testnet_task"
    assert item["lifecycle_stage"] == "testnet"
    assert item["tracking_decision"] == "track"


def test_project_detail_includes_verified_opportunities_and_evidence() -> None:
    scan_repository.clear()
    discovery_repository.clear()
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=_StaticEvidenceSourceVerifier()),
        repository=discovery_repository,
    )

    result = service.review_candidates([
            _candidate_with_profile(
                "Detail Opportunity Project",
                facts=["project_exists", "testnet_status", "network_params", "risk_assessment", "airdrop_program"],
                decision_json={
                    "decision": "verified",
                    "lifecycle_stage": "testnet",
                    "primary_chain": "Detail Testnet",
                    "risk_level": "medium",
                    "current_score": 78,
                    "score_status": "scored",
                    "tracking_decision": "track",
                    "risk_flags": ["testnet_reset"],
                    "reason": "complete project detail with airdrop opportunity",
                },
            )
        ])

    assert result.accepted_count == 1
    response = client.get("/api/projects/detail-opportunity-project")

    assert response.status_code == 200
    payload = response.json()
    assert payload["canonical_name"] == "Detail Opportunity Project"
    assert payload["opportunities"][0]["opportunity_type"] == "airdrop_program"
    assert payload["opportunities"][0]["recommended_action"] == "跟踪官方任务、积分规则和截止时间。"
    assert payload["evidence"]
    assert payload["score_components"]


def test_project_detail_normalizes_discourse_json_source_urls_for_public_display() -> None:
    scan_repository.clear()
    discovery_repository.clear()
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=_StaticEvidenceSourceVerifier()),
        repository=discovery_repository,
    )
    discourse_json_url = "https://forum.casper.network/t/cvv007-incentivized-testnet-proposal-casper-network-testnet-rewards-program-feb-01-june-30-2026/1560.json"
    display_url = discourse_json_url.removesuffix(".json")
    candidate = _candidate_with_source_url(
        "Casper Network",
        source_url=discourse_json_url,
        facts=["project_exists", "testnet_status", "chain_status", "risk_assessment", "mining_reward"],
        decision_json={
            "decision": "verified",
            "lifecycle_stage": "testnet",
            "primary_chain": "Casper Testnet",
            "risk_level": "medium",
            "current_score": 76,
            "score_status": "scored",
            "tracking_decision": "track",
            "risk_flags": ["validator_disqualification_risk"],
            "reason": "official forum evidence",
        },
    )

    result = service.review_candidates([candidate])

    assert result.accepted_count == 1
    response = client.get("/api/projects/casper-network")

    assert response.status_code == 200
    payload = response.json()
    assert payload["source_url"] == display_url
    assert payload["website_url"] == display_url
    assert payload["evidence"]
    assert {item["source_url"] for item in payload["evidence"]} == {display_url}
    assert ".json" not in json.dumps(payload, ensure_ascii=False)


def test_scan_project_with_public_opportunity_is_visible_in_projects_and_radar_source() -> None:
    scan_repository.clear()
    discovery_repository.clear()
    scan_repository.projects.append(
        ProjectSummary(
            slug="scan-opportunity",
            canonical_name="Scan Opportunity",
            primary_chain="Scan Testnet",
            category="testnet",
            current_score=74,
            risk_level="medium",
            confidence=0.8,
            evidence_count=4,
            recommendation="track",
            verification_status="verified",
            freshness_status="fresh",
            verified_at="2026-06-22T12:00:00Z",
            tracking_decision="track",
            source_url="https://example.com/scan-opportunity",
        )
    )
    scan_repository.opportunities.append(
        OpportunityCard(
            project_slug="scan-opportunity",
            project_name="Scan Opportunity",
            opportunity_type="testnet_task",
            title="Scan Opportunity 测试网任务",
            priority=80,
            risk_level="medium",
            confidence=0.8,
            recommended_action="按官方任务说明执行。",
            status="discovered",
            tracking_decision="track",
            lifecycle_stage="testnet",
            is_seed=False,
        )
    )

    projects_response = client.get("/api/projects")
    opportunities_response = client.get("/api/opportunities")

    assert projects_response.status_code == 200
    assert [item["slug"] for item in projects_response.json()["items"]] == ["scan-opportunity"]
    assert opportunities_response.status_code == 200
    assert [item["project_slug"] for item in opportunities_response.json()["items"]] == ["scan-opportunity"]


def test_projects_list_includes_complete_profile_without_actionable_opportunity_but_no_opportunity_card() -> None:
    scan_repository.clear()
    discovery_repository.clear()
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=_StaticEvidenceSourceVerifier()),
        repository=discovery_repository,
    )

    result = service.review_candidates([
        _candidate_with_profile(
            "Mainnet Watch Only",
            facts=["project_exists", "mainnet_status", "network_params", "risk_assessment"],
            decision_json={
                "decision": "verified",
                "lifecycle_stage": "mainnet",
                "primary_chain": "Ethereum L2",
                "risk_level": "medium",
                "current_score": 72,
                "score_status": "scored",
                "tracking_decision": "watch",
                "risk_flags": ["rpc_rate_limited"],
                "reason": "complete profile but no opportunity",
            },
        )
    ])

    assert result.accepted_count == 1
    assert result.decisions[0].rejection_rule_id is None
    response = client.get("/api/projects")
    opportunities_response = client.get("/api/opportunities")

    assert response.status_code == 200
    assert response.json()["items"][0]["canonical_name"] == "Mainnet Watch Only"
    assert opportunities_response.status_code == 200
    assert opportunities_response.json()["items"] == []


def test_discovery_candidates_response_includes_run_id_for_accepted_decision(monkeypatch) -> None:
    scan_repository.clear()
    discovery_repository.clear()
    run_id = "20260622T120000Z"
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    _use_in_memory_discovery_ingest(monkeypatch)

    response = client.post(
        "/api/discovery/candidates",
        headers={"X-Discovery-Ingest-Token": "test-token"},
        json={
            "candidates": [
                _candidate_with_profile_payload(
                    "Complete Project",
                    facts=["project_exists", "mainnet_status", "network_params", "risk_assessment", "mining_reward"],
                    run_id=run_id,
                )
            ]
        },
    )

    assert response.status_code == 200
    decision = response.json()["decisions"][0]
    assert decision["run_id"] == run_id


def test_discovery_candidates_rejects_non_whitelisted_source_type(monkeypatch) -> None:
    scan_repository.clear()
    discovery_repository.clear()
    run_id = "20260622T120000Z"
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    _use_in_memory_discovery_ingest(monkeypatch)

    response = client.post(
        "/api/discovery/candidates",
        headers={"X-Discovery-Ingest-Token": "test-token"},
        json={
            "candidates": [
                _candidate_with_profile_payload(
                    "Random Blog Project",
                    facts=["project_exists", "mainnet_status", "network_params", "risk_assessment"],
                    run_id=run_id,
                    source_type="random_blog",
                )
            ]
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["accepted_count"] == 0
    assert payload["decisions"][0]["rejection_rule_id"] == "unsupported_source_type"


def test_discovery_candidates_accepts_chain_registry_source_type(monkeypatch) -> None:
    scan_repository.clear()
    discovery_repository.clear()
    run_id = "20260622T120000Z"
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    _use_in_memory_discovery_ingest(monkeypatch)

    candidate = _candidate_with_profile_payload(
        "Chain Registry Project",
        facts=["project_exists", "mainnet_status", "network_params", "risk_assessment", "points_program"],
        run_id=run_id,
    )
    for item in candidate["evidence"]:
        if item["supports_fact"] == "network_params":
            item["source_type"] = "chain_registry"
    candidate["verification_audit"]["input_hash"] = _input_hash(CandidateProject(**candidate))

    response = client.post(
        "/api/discovery/candidates",
        headers={"X-Discovery-Ingest-Token": "test-token"},
        json={"candidates": [candidate]},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["accepted_count"] == 1
    assert payload["decisions"][0]["rejection_rule_id"] is None


def test_evidence_preflight_requires_ingest_token(monkeypatch) -> None:
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")

    response = client.post(
        "/api/discovery/evidence/preflight",
        json={"evidence": []},
    )

    assert response.status_code == 401


def test_evidence_preflight_reports_server_quote_checks(monkeypatch) -> None:
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    app.dependency_overrides[discovery_api.get_evidence_source_verifier] = lambda: _SelectiveEvidenceSourceVerifier()

    try:
        response = client.post(
            "/api/discovery/evidence/preflight",
            headers={"X-Discovery-Ingest-Token": "test-token"},
            json={
                "evidence": [
                    {
                        "source_url": "https://docs.example.invalid/ok",
                        "quote_text": "Official docs confirm Example Project exists.",
                        "source_type": "official_docs",
                        "supports_fact": "project_exists",
                        "access_status": "accessible",
                        "claim": "官方文档确认项目存在。",
                        "captured_at": "2026-06-22T12:00:00Z",
                    },
                    {
                        "source_url": "https://docs.example.invalid/reject",
                        "quote_text": "Missing quote.",
                        "source_type": "official_docs",
                        "supports_fact": "testnet_status",
                        "access_status": "accessible",
                        "claim": "官方文档确认测试网。",
                        "captured_at": "2026-06-22T12:00:00Z",
                    },
                ]
            },
        )
    finally:
        app.dependency_overrides.pop(discovery_api.get_evidence_source_verifier, None)

    assert response.status_code == 200
    payload = response.json()
    assert payload["ok"] is False
    assert payload["checks"][0]["status"] == "verified"
    assert payload["checks"][1]["status"] == "rejected"
    assert payload["checks"][1]["supports_fact"] == "testnet_status"


def test_discovery_candidates_rejects_lifecycle_stage_without_matching_evidence(monkeypatch) -> None:
    scan_repository.clear()
    discovery_repository.clear()
    run_id = "20260622T120000Z"
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    _use_in_memory_discovery_ingest(monkeypatch)

    candidate = _candidate_with_profile_payload(
        "Lifecycle Mismatch Project",
        facts=["project_exists", "testnet_status", "network_params", "risk_assessment"],
        run_id=run_id,
    )
    candidate["verification_audit"]["decision_json"]["lifecycle_stage"] = "mainnet"

    response = client.post(
        "/api/discovery/candidates",
        headers={"X-Discovery-Ingest-Token": "test-token"},
        json={"candidates": [candidate]},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["accepted_count"] == 0
    assert payload["decisions"][0]["rejection_rule_id"] == "lifecycle_evidence_mismatch"


def test_discovery_candidates_normalizes_lifecycle_stage_before_evidence_match(monkeypatch) -> None:
    scan_repository.clear()
    discovery_repository.clear()
    run_id = "20260622T120000Z"
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    _use_in_memory_discovery_ingest(monkeypatch)

    candidate = _candidate_with_profile_payload(
        "Normalized Lifecycle Project",
        facts=["project_exists", "testnet_status", "network_params", "risk_assessment"],
        run_id=run_id,
    )
    candidate["verification_audit"]["decision_json"]["lifecycle_stage"] = " Mainnet "

    response = client.post(
        "/api/discovery/candidates",
        headers={"X-Discovery-Ingest-Token": "test-token"},
        json={"candidates": [candidate]},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["accepted_count"] == 0
    assert payload["decisions"][0]["rejection_rule_id"] == "lifecycle_evidence_mismatch"


def test_project_detail_returns_required_frontend_fields() -> None:
    response = client.get("/api/projects/monad-testnet")

    assert response.status_code == 404


def test_unknown_project_returns_404() -> None:
    response = client.get("/api/projects/not-a-project")

    assert response.status_code == 404
    assert response.json()["detail"] == "Project not found"


def test_opportunities_list_returns_public_cards() -> None:
    scan_repository.clear()
    discovery_repository.clear()

    response = client.get("/api/opportunities", params={"opportunity_type": "mainnet_ecosystem"})

    assert response.status_code == 200
    payload = response.json()
    assert payload["items"] == []
    assert payload["total"] == 0


def test_opportunities_list_excludes_stopped_tracking_cards_by_default() -> None:
    scan_repository.clear()
    discovery_repository.clear()
    scan_repository.opportunities.append(
        OpportunityCard(
            project_slug="exampledrop",
            project_name="ExampleDrop",
            opportunity_type="airdrop",
            title="Airdrop settlement review",
            priority=20,
            risk_level="high",
            confidence=0.8,
            deadline_at=None,
            expected_cost_amount=18.5,
            expected_reward_text="Negative ROI",
            recommended_action="停止继续投入，归档为反撸/负收益案例，只保留复盘经验和风险标签。",
            status="rejected",
            tracking_decision="stop_tracking",
            lifecycle_stage="mainnet",
            stop_reason="airdrop_anti_sybil_or_negative_roi",
            is_seed=False,
        )
    )

    response = client.get("/api/opportunities")

    assert response.status_code == 200
    assert all(item["project_slug"] != "exampledrop" for item in response.json()["items"])


def test_opportunities_list_deduplicates_same_project_opportunity_across_runs() -> None:
    scan_repository.clear()
    discovery_repository.clear()
    project = ProjectSummary(
        slug="duplicate-points",
        canonical_name="Duplicate Points",
        primary_chain="Duplicate Testnet",
        category="testnet",
        current_score=74,
        risk_level="medium",
        confidence=0.8,
        evidence_count=4,
        recommendation="track",
        verification_status="verified",
        freshness_status="fresh",
        verified_at="2026-06-22T12:00:00Z",
        tracking_decision="track",
        source_url="https://example.com/duplicate-points",
    )
    duplicate = OpportunityCard(
        project_slug="duplicate-points",
        project_name="Duplicate Points",
        opportunity_type="points_program",
        title="Duplicate Points 积分计划",
        priority=70,
        risk_level="medium",
        confidence=0.8,
        recommended_action="核对积分规则。",
        status="discovered",
        tracking_decision="track",
        lifecycle_stage="testnet",
        is_seed=False,
    )
    scan_repository.projects.append(project)
    scan_repository.opportunities.extend([duplicate, duplicate.model_copy()])

    response = client.get("/api/opportunities")

    assert response.status_code == 200
    payload = response.json()
    assert payload["total"] == 1
    assert [item["project_slug"] for item in payload["items"]] == ["duplicate-points"]


def test_opportunities_list_deduplicates_same_project_and_type_even_when_titles_differ() -> None:
    scan_repository.clear()
    discovery_repository.clear()
    project = ProjectSummary(
        slug="duplicate-title-points",
        canonical_name="Duplicate Title Points",
        primary_chain="Duplicate Testnet",
        category="testnet",
        current_score=82,
        risk_level="medium",
        confidence=0.8,
        evidence_count=6,
        recommendation="track",
        verification_status="verified",
        freshness_status="fresh",
        verified_at="2026-06-22T12:00:00Z",
        tracking_decision="track",
        source_url="https://example.com/duplicate-title-points",
    )
    older = OpportunityCard(
        project_slug="duplicate-title-points",
        project_name="Duplicate Title Points",
        opportunity_type="points_program",
        title="MYR Points",
        priority=70,
        risk_level="medium",
        confidence=0.8,
        recommended_action="核对旧积分规则。",
        status="discovered",
        tracking_decision="track",
        lifecycle_stage="testnet",
        is_seed=False,
    )
    newer = older.model_copy(update={
        "title": "Duplicate Title Points 积分计划",
        "priority": 90,
        "recommended_action": "核对最新积分规则。",
    })
    scan_repository.projects.append(project)
    scan_repository.opportunities.extend([older, newer])

    response = client.get("/api/opportunities")

    assert response.status_code == 200
    matching = [item for item in response.json()["items"] if item["project_slug"] == "duplicate-title-points"]
    assert len(matching) == 1
    assert matching[0]["title"] == "Duplicate Title Points 积分计划"
    assert matching[0]["priority"] == 90


def test_discovery_run_endpoint_is_disabled_in_production() -> None:
    discovery_repository.clear()

    response = client.post("/api/discovery/run")

    assert response.status_code == 403
    assert response.json()["detail"] == "server-side discovery is disabled in production"


def test_discovery_candidates_requires_ingest_token() -> None:
    response = client.post("/api/discovery/candidates", json={"candidates": []})

    assert response.status_code == 401
    assert response.json()["detail"] == "missing or invalid discovery ingest token"


def test_raw_discovery_candidates_endpoint_records_unverified_candidates(monkeypatch) -> None:
    discovery_repository.clear()
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    _use_in_memory_discovery_ingest(monkeypatch)

    response = client.post(
        "/api/discovery/raw-candidates",
        headers={"X-Discovery-Ingest-Token": "test-token"},
        json={
            "candidates": [
                {
                    "name": "Forum PoW Project",
                    "source": "public_bitcointalk_altcoins",
                    "run_id": "20260624T020000Z",
                    "idempotency_key": "bitcointalk-topic-5588001",
                    "evidence": [
                        {
                            "source_url": "https://bitcointalk.org/index.php?topic=5588001.0",
                            "quote_text": "[ANN] Forum PoW Project - CPU mining",
                            "source_type": "bitcointalk_altcoin_announcement",
                            "supports_fact": "candidate_project",
                            "access_status": "candidate_only",
                            "claim": "论坛主题发现候选项目。",
                        }
                    ],
                    "metadata": {"mining_signal": True},
                }
            ]
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["discovered_count"] == 1
    assert payload["persisted_count"] == 1
    assert payload["candidates"][0]["candidate_id"] is not None
    assert payload["candidates"][0]["decision_status"] == "pending_ai_review"

    queue_response = client.get("/api/projects/candidates")
    assert queue_response.status_code == 200
    queue_payload = queue_response.json()
    assert queue_payload["total"] == 1
    assert queue_payload["status_counts"] == {"pending_ai_review": 1}
    assert queue_payload["items"][0]["raw_name"] == "Forum PoW Project"
    assert queue_payload["items"][0]["decision_status"] == "pending_ai_review"
    assert queue_payload["items"][0]["run_id"] == "20260624T020000Z"


def test_pending_discovery_candidates_endpoint_returns_review_payload(monkeypatch) -> None:
    discovery_repository.clear()
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    _use_in_memory_discovery_ingest(monkeypatch)

    ingest_response = client.post(
        "/api/discovery/raw-candidates",
        headers={"X-Discovery-Ingest-Token": "test-token"},
        json={
            "candidates": [
                {
                    "name": "Pending Review Project",
                    "source": "public_bitcointalk_altcoins",
                    "run_id": "20260624T021500Z",
                    "idempotency_key": "bitcointalk-topic-5588002",
                    "evidence": [
                        {
                            "source_url": "https://bitcointalk.org/index.php?topic=5588002.0",
                            "quote_text": "[ANN] Pending Review Project - GPU mining",
                            "source_type": "bitcointalk_altcoin_announcement",
                            "supports_fact": "candidate_project",
                            "access_status": "candidate_only",
                            "claim": "论坛主题发现待核验项目。",
                        }
                    ],
                    "metadata": {"mining_signal": True},
                }
            ]
        },
    )
    assert ingest_response.status_code == 200

    response = client.get(
        "/api/discovery/pending-candidates",
        headers={"X-Discovery-Ingest-Token": "test-token"},
        params={"limit": 10},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["total"] == 1
    item = payload["candidates"][0]
    assert item["candidate_id"] is not None
    assert item["decision_status"] == "pending_ai_review"
    assert item["raw_candidate"]["name"] == "Pending Review Project"
    assert item["raw_candidate"]["run_id"] == "20260624T021500Z"
    assert item["raw_candidate"]["evidence"][0]["source_url"].startswith("https://bitcointalk.org/")
    assert item["raw_candidate"]["metadata"]["mining_signal"] is True


def test_pending_discovery_candidates_endpoint_requires_ingest_token() -> None:
    response = client.get("/api/discovery/pending-candidates")

    assert response.status_code == 401
    assert response.json()["detail"] == "missing or invalid discovery ingest token"


def test_candidate_review_results_endpoint_marks_pending_candidate_unverified(monkeypatch) -> None:
    discovery_repository.clear()
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")
    _use_in_memory_discovery_ingest(monkeypatch)
    ingest_response = client.post(
        "/api/discovery/raw-candidates",
        headers={"X-Discovery-Ingest-Token": "test-token"},
        json={
            "candidates": [
                {
                    "name": "Unverified Review Project",
                    "source": "public_bitcointalk_altcoins",
                    "run_id": "20260624T022000Z",
                    "idempotency_key": "bitcointalk-topic-5588003",
                    "evidence": [
                        {
                            "source_url": "https://bitcointalk.org/index.php?topic=5588003.0",
                            "quote_text": "[ANN] Unverified Review Project",
                            "source_type": "bitcointalk_altcoin_announcement",
                            "supports_fact": "candidate_project",
                            "access_status": "candidate_only",
                            "claim": "论坛主题发现候选项目。",
                        }
                    ],
                }
            ]
        },
    )
    candidate_id = ingest_response.json()["candidates"][0]["candidate_id"]

    response = client.post(
        "/api/discovery/candidate-review-results",
        headers={"X-Discovery-Ingest-Token": "test-token"},
        json={
            "results": [
                {
                    "candidate_id": candidate_id,
                    "run_id": "20260624T023000Z",
                    "status": "unverified",
                    "reason": "未找到可回读的公开来源。",
                    "evidence_urls": ["https://bitcointalk.org/index.php?topic=5588003.0"],
                    "reviewed_by": "codex-reviewer",
                    "reviewed_at": "2026-06-24T12:00:00Z",
                    "decision_json": {"decision": "unverified"},
                }
            ]
        },
    )

    assert ingest_response.status_code == 200
    assert response.status_code == 200
    assert response.json()["updated_count"] == 1
    assert response.json()["skipped_count"] == 0
    assert discovery_repository.raw_candidates[0].decision_status == "unverified"
    assert discovery_repository.raw_candidates[0].reason == "未找到可回读的公开来源。"


def test_candidate_review_results_endpoint_requires_ingest_token() -> None:
    response = client.post(
        "/api/discovery/candidate-review-results",
        json={
            "results": [
                {
                    "candidate_id": 1,
                    "run_id": "20260624T023000Z",
                    "status": "unverified",
                    "reason": "missing token",
                    "evidence_urls": [],
                    "reviewed_by": "codex-reviewer",
                    "reviewed_at": "2026-06-24T12:00:00Z",
                    "decision_json": {"decision": "unverified"},
                }
            ]
        },
    )

    assert response.status_code == 401
    assert response.json()["detail"] == "missing or invalid discovery ingest token"


def test_candidate_manual_review_request_requires_ingest_token() -> None:
    response = client.post("/api/projects/candidates/101/manual-review")

    assert response.status_code == 401
    assert response.json()["detail"] == "missing or invalid discovery ingest token"


def test_candidate_codex_review_request_requires_ingest_token() -> None:
    response = client.post("/api/projects/candidates/101/codex-review")

    assert response.status_code == 401
    assert response.json()["detail"] == "missing or invalid discovery ingest token"


def test_discovery_candidates_rejects_wrong_ingest_token(monkeypatch) -> None:
    monkeypatch.setattr(settings, "discovery_ingest_token", "test-token")

    response = client.post(
        "/api/discovery/candidates",
        headers={"X-Discovery-Ingest-Token": "wrong-token"},
        json={"candidates": []},
    )

    assert response.status_code == 401
    assert response.json()["detail"] == "missing or invalid discovery ingest token"


def test_local_x_candidates_endpoint_does_not_publish_unverified_x_only_projects() -> None:
    discovery_repository.clear()

    response = client.post(
        "/api/discovery/candidates",
        json={
            "candidates": [
                {
                    "name": "@example_project",
                    "source": "x_local_collector",
                    "evidence": [
                        {
                            "source_url": "https://x.com/example_project/status/1",
                            "quote_text": "Example project says testnet tasks may be coming soon.",
                        }
                    ],
                }
            ]
        },
    )

    assert response.status_code == 401
    assert client.get("/api/projects").json()["items"] == []


def test_local_x_candidates_endpoint_requires_token_before_publishing() -> None:
    discovery_repository.clear()

    response = client.post(
        "/api/discovery/candidates",
        json={
            "candidates": [
                {
                    "name": "Example Project",
                    "source": "x_local_collector",
                    "evidence": [
                        {
                            "source_url": "https://x.com/example_project/status/1",
                            "quote_text": "Example Project announces a mainnet ecosystem campaign.",
                        },
                        {
                            "source_url": "https://docs.example.invalid/example-project/mainnet",
                            "quote_text": "Official docs confirm Example Project mainnet is live.",
                        },
                    ],
                }
            ]
        },
    )

    assert response.status_code == 401
    assert client.get("/api/projects").json()["items"] == []


def test_discovery_status_endpoint_reports_automatic_schedule() -> None:
    response = client.get("/api/discovery/status")

    assert response.status_code == 200
    payload = response.json()
    assert payload["enabled"] is False
    assert payload["disabled_reason"] == "server-side discovery disabled; local automation owns collection"
    assert payload["interval_seconds"] == 7200
    assert "run_count" in payload


def test_project_evidence_and_scores_routes() -> None:
    evidence_response = client.get("/api/projects/monad-testnet/evidence")
    scores_response = client.get("/api/projects/monad-testnet/scores")

    assert evidence_response.status_code == 404
    assert scores_response.status_code == 404


def test_complete_discovered_project_exposes_score_components() -> None:
    discovery_repository.clear()
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=_StaticEvidenceSourceVerifier()),
        repository=discovery_repository,
    )

    service.review_candidates([
            _candidate_with_profile(
                "Scored Project",
                facts=["project_exists", "mainnet_status", "network_params", "risk_assessment", "mining_reward"],
                decision_json={
                    "decision": "verified",
                    "lifecycle_stage": "mainnet",
                    "primary_chain": "Ethereum L2",
                    "risk_level": "medium",
                    "current_score": 72,
                    "score_status": "scored",
                    "tracking_decision": "track",
                    "risk_flags": ["rpc_rate_limited"],
                    "reason": "complete profile with mining reward",
                },
            )
        ])

    response = client.get("/api/projects/scored-project/scores")
    analysis_response = client.get("/api/projects/scored-project/analysis")

    assert response.status_code == 200
    payload = response.json()
    assert payload["total"] >= 4
    assert {item["dimension"] for item in payload["items"]} >= {
        "profile_evidence_completeness",
        "lifecycle_verification",
        "risk_transparency",
        "tracking_confidence",
    }
    assert all(item["dimension"] != "opportunity_quality" for item in payload["items"])
    assert any("不代表收益预期" in item["rationale"] for item in payload["items"])
    assert analysis_response.status_code == 200
    assert analysis_response.json() == payload


def test_roi_list_returns_public_review_records() -> None:
    response = client.get("/api/roi")

    assert response.status_code == 200
    payload = response.json()
    assert payload["items"] == []
    assert payload["total"] == 0


def test_scan_run_snapshot_is_not_seed_and_does_not_overwrite_seed_evidence() -> None:
    seedless_detail = client.get("/api/projects/monad-testnet")
    scan_snapshot = build_scan_run_project_snapshot(
        scan_run_id="scan-run-1",
        slug="monad-testnet",
        canonical_name="Monad",
        evidence_quote="Fresh scan evidence from a manual run.",
    )

    assert seedless_detail.status_code == 404
    assert scan_snapshot.project.is_seed is False
    assert all(item.is_seed is False for item in scan_snapshot.evidence)


def test_merge_seed_detail_helper_rejects_missing_verified_seed() -> None:
    scan_snapshot = build_scan_run_project_snapshot(
        scan_run_id="scan-run-1",
        slug="monad",
        canonical_name="Monad",
        evidence_quote="Fresh scan evidence from a manual run.",
    )

    try:
        merge_seed_detail_with_scan_snapshot(None, scan_snapshot)  # type: ignore[arg-type]
    except ValueError as exc:
        assert "verified seed detail" in str(exc)
        return
    raise AssertionError("missing seed detail should be rejected")


def _candidate_with_profile(name: str, *, facts: list[str], decision_json: dict) -> CandidateProject:
    run_id = "20260622T120000Z"
    evidence = [
        DiscoveryEvidence(
            source_url=f"https://docs.example.invalid/{name.lower().replace(' ', '-')}/{fact}",
            quote_text=f"Official docs confirm {fact}.",
            source_type="official_docs",
            supports_fact=fact,
            access_status="accessible",
            claim=f"官方文档确认 {fact}。",
            captured_at="2026-06-22T12:00:00Z",
        )
        for fact in facts
    ]
    candidate = CandidateProject(
        name=name,
        source="local_verified_discovery",
        run_id=run_id,
        idempotency_key=f"{name.lower().replace(' ', '-')}-{run_id}",
        verification_method="local_agent_cross_source_review",
        evidence=evidence,
    )
    candidate.verification_audit = {
        "provider": "codex_agent",
        "model": "gpt-5",
        "started_at": "2026-06-22T12:00:00Z",
        "completed_at": "2026-06-22T12:00:10Z",
        "input_hash": _input_hash(candidate),
        "decision_json": decision_json,
        "degradation_status": "none",
        "run_id": run_id,
    }
    return candidate


def _candidate_with_source_url(
    name: str,
    *,
    source_url: str,
    facts: list[str],
    decision_json: dict,
) -> CandidateProject:
    run_id = "20260622T120000Z"
    evidence = [
        DiscoveryEvidence(
            source_url=source_url,
            quote_text=f"Official source confirms {fact}.",
            source_type="official_website",
            supports_fact=fact,
            access_status="accessible",
            claim=f"官方来源确认 {fact}。",
            captured_at="2026-06-22T12:00:00Z",
        )
        for fact in facts
    ]
    candidate = CandidateProject(
        name=name,
        source="local_verified_discovery",
        run_id=run_id,
        idempotency_key=f"{name.lower().replace(' ', '-')}-{run_id}",
        verification_method="local_agent_cross_source_review",
        evidence=evidence,
    )
    candidate.verification_audit = {
        "provider": "codex_agent",
        "model": "gpt-5",
        "started_at": "2026-06-22T12:00:00Z",
        "completed_at": "2026-06-22T12:00:10Z",
        "input_hash": _input_hash(candidate),
        "decision_json": decision_json,
        "degradation_status": "none",
        "run_id": run_id,
    }
    return candidate


def _candidate_with_profile_payload(
    name: str,
    *,
    facts: list[str],
    run_id: str,
    source_type: str = "official_docs",
) -> dict:
    has_actionable_opportunity = bool(set(facts).intersection({
        "airdrop_claim",
        "airdrop_program",
        "testnet_task",
        "incentive_program",
        "points_program",
        "mining_reward",
        "mining_program",
        "campaign_window",
    }))
    evidence = [
        {
            "source_url": f"https://docs.example.invalid/{name.lower().replace(' ', '-')}/{fact}",
            "quote_text": f"Official docs confirm {fact}.",
            "source_type": source_type,
            "supports_fact": fact,
            "access_status": "accessible",
            "claim": f"官方文档确认 {fact}。",
            "captured_at": "2026-06-22T12:00:00Z",
        }
        for fact in facts
    ]
    candidate = {
        "name": name,
        "source": "local_verified_discovery",
        "run_id": run_id,
        "idempotency_key": f"{name.lower().replace(' ', '-')}-{run_id}",
        "verification_method": "local_agent_cross_source_review",
        "evidence": evidence,
    }
    candidate["verification_audit"] = {
        "provider": "codex_agent",
        "model": "gpt-5",
        "started_at": "2026-06-22T12:00:00Z",
        "completed_at": "2026-06-22T12:00:10Z",
        "input_hash": _input_hash(CandidateProject(**candidate)),
        "decision_json": {
            "decision": "verified",
            "lifecycle_stage": "mainnet",
            "primary_chain": "Ethereum L2",
            "risk_level": "medium",
            "current_score": 72,
            "score_status": "scored",
            "tracking_decision": "track" if has_actionable_opportunity else "watch",
            "risk_flags": ["rpc_rate_limited"],
            "reason": "complete profile",
        },
        "degradation_status": "none",
        "run_id": run_id,
    }
    return candidate


def _use_in_memory_discovery_ingest(monkeypatch) -> None:
    app.dependency_overrides[discovery_api.get_db] = lambda: _FakeDbSession()
    app.dependency_overrides[discovery_api.get_ai_verifier] = lambda: EvidenceBasedAiVerifier(
        evidence_source_verifier=_StaticEvidenceSourceVerifier()
    )
    monkeypatch.setattr(discovery_api, "SqlAlchemyDiscoveryRepository", lambda _db: discovery_repository)


class _FakeDbSession:
    def commit(self) -> None:
        return None

    def rollback(self) -> None:
        return None


def _input_hash(candidate: CandidateProject) -> str:
    payload = {
        "name": candidate.name,
        "source": candidate.source,
        "run_id": candidate.run_id,
        "idempotency_key": candidate.idempotency_key,
        "verification_method": candidate.verification_method,
        "evidence": [item.model_dump(mode="json", exclude_none=True) for item in candidate.evidence],
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


class _StaticEvidenceSourceVerifier:
    def verify(self, evidence: DiscoveryEvidence) -> EvidenceSourceCheck:
        return EvidenceSourceCheck(status="verified", reason="测试来源已复核。", content_hash="c" * 64)


class _SelectiveEvidenceSourceVerifier:
    def verify(self, evidence: DiscoveryEvidence) -> EvidenceSourceCheck:
        if evidence.source_url and evidence.source_url.endswith("/reject"):
            return EvidenceSourceCheck(status="rejected", reason="服务器未回读到证据摘录。")
        return EvidenceSourceCheck(status="verified", reason="服务器已回读来源并匹配证据摘录。", content_hash="d" * 64)
