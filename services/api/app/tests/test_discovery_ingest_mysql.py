import hashlib
import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Analysis, EvidenceItem, Opportunity, Project, ProjectCandidate
from app.services.discovery_service import (
    CandidateProject,
    DiscoveryEvidence,
    DiscoveryService,
    EvidenceBasedAiVerifier,
    EvidenceSourceCheck,
    RawDiscoveryCandidate,
    SqlAlchemyDiscoveryRepository,
)
from app.services.project_service import SqlAlchemyProjectReader
from app.tests.mysql_fixtures import mysql_session


def test_verified_local_discovery_candidate_writes_mysql_and_is_idempotent(mysql_session: Session) -> None:
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier()),
        repository=SqlAlchemyDiscoveryRepository(mysql_session),
    )
    candidate = _verified_candidate(f"Example Project {uuid4().hex[:8]}")

    first = service.review_candidates([candidate])
    mysql_session.commit()
    second = service.review_candidates([candidate])
    mysql_session.commit()

    assert first.accepted_count == 1
    assert second.accepted_count == 1
    project_id = mysql_session.scalar(select(Project.id).where(Project.slug == _slug(candidate.name)))
    candidate_id = mysql_session.scalar(
        select(ProjectCandidate.id).where(ProjectCandidate.raw_name == candidate.name)
    )
    assert project_id is not None
    assert candidate_id is not None
    assert _count(mysql_session, EvidenceItem, EvidenceItem.project_id == project_id) == len(candidate.evidence)
    assert _count(mysql_session, Analysis, Analysis.project_id == project_id) == 1
    assert _count(mysql_session, Analysis, Analysis.candidate_id == candidate_id) == 1
    assert _count(mysql_session, Opportunity, Opportunity.project_id == project_id) == 1
    opportunity = mysql_session.scalar(select(Opportunity).where(Opportunity.project_id == project_id))
    assert opportunity is not None
    assert opportunity.opportunity_type == "mining_reward"
    assert opportunity.status == "discovered"


def test_pending_queue_rotates_exported_candidates(mysql_session: Session) -> None:
    repository = SqlAlchemyDiscoveryRepository(mysql_session)
    now = datetime.now(UTC).replace(tzinfo=None)
    names = [f"Queue Rotate {index} {uuid4().hex[:8]}" for index in range(3)]
    for index, name in enumerate(names):
        mysql_session.add(
            ProjectCandidate(
                candidate_fingerprint=hashlib.sha256(name.encode()).hexdigest(),
                raw_name=name,
                normalized_name=_slug(name),
                platform="public_airdrops_io",
                decision_status="pending_ai_review",
                metadata_json={"run_id": "20260624T050000Z"},
                updated_at=now - timedelta(minutes=30 - index),
            )
        )
    mysql_session.commit()

    first = repository.list_pending_raw_candidates(limit=2)
    mysql_session.commit()
    second = repository.list_pending_raw_candidates(limit=2)

    assert [item.raw_name for item in first.candidates] == names[:2]
    assert second.candidates[0].raw_name == names[2]


def test_verified_candidate_promotes_profile_summary_and_links_to_project(mysql_session: Session) -> None:
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier()),
        repository=SqlAlchemyDiscoveryRepository(mysql_session),
    )
    name = f"Profile Project {uuid4().hex[:8]}"
    candidate = _verified_candidate(name)

    result = service.review_candidates([candidate])
    mysql_session.commit()

    assert result.accepted_count == 1
    project = mysql_session.scalar(select(Project).where(Project.slug == _slug(name)))
    assert project is not None
    assert project.summary == "官方文档确认项目存在。"
    assert project.website_url == f"https://docs.example.invalid/{_slug(name)}"


def test_sqlalchemy_public_reader_excludes_archived_tracking_project(mysql_session: Session) -> None:
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier()),
        repository=SqlAlchemyDiscoveryRepository(mysql_session),
    )
    candidate = _verified_candidate(f"Archived Tracking {uuid4().hex[:8]}")
    result = service.review_candidates([candidate])
    mysql_session.commit()
    project_id = result.decisions[0].project_id
    assert project_id is not None
    project = mysql_session.get(Project, project_id)
    assert project is not None
    project.tracking_decision = "archive"
    mysql_session.commit()

    reader = SqlAlchemyProjectReader(mysql_session)
    projects, project_total = reader.list_projects(page=1, page_size=20)
    opportunities, opportunity_total = reader.list_opportunities(page=1, page_size=20)

    assert project_total == 0
    assert projects == []
    assert opportunity_total == 0
    assert opportunities == []
    assert reader.get_project(project.slug) is None
    assert reader.list_evidence(project.slug) is None
    assert reader.list_scores(project.slug) is None


def test_accepted_candidate_renames_existing_campaign_title_project_to_canonical_project_name(
    mysql_session: Session,
) -> None:
    old_name = f"Casper Network Testnet Rewards Program {uuid4().hex[:8]}"
    canonical_name = old_name.replace(" Testnet Rewards Program", "")
    old_slug = _slug(old_name)
    old_project = Project(slug=old_slug, canonical_name=old_name)
    mysql_session.add(old_project)
    mysql_session.commit()

    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier()),
        repository=SqlAlchemyDiscoveryRepository(mysql_session),
    )
    candidate = _verified_candidate(old_name).model_copy(
        update={
            "verification_audit": {
                **_verified_candidate(old_name).verification_audit,
                "decision_json": {
                    **_verified_candidate(old_name).verification_audit["decision_json"],
                    "project_name": canonical_name,
                },
            }
        }
    )

    result = service.review_candidates([candidate])
    mysql_session.commit()

    assert result.accepted_count == 1
    assert result.decisions[0].project_id == old_project.id
    assert mysql_session.scalar(select(Project.id).where(Project.slug == old_slug)) is None
    renamed = mysql_session.scalar(select(Project).where(Project.slug == _slug(canonical_name)))
    assert renamed is not None
    assert renamed.id == old_project.id
    assert renamed.canonical_name == canonical_name


def test_accepted_parenthetical_alias_reuses_existing_verified_project(
    mysql_session: Session,
) -> None:
    canonical_name = f"Arcium Alias Target {uuid4().hex[:8]}"
    alias_name = f"{canonical_name} (Elusiv)"
    existing_project = Project(
        slug=_slug(canonical_name),
        canonical_name=canonical_name,
        verification_status="verified",
    )
    mysql_session.add(existing_project)
    mysql_session.commit()

    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier()),
        repository=SqlAlchemyDiscoveryRepository(mysql_session),
    )
    candidate = _verified_candidate(alias_name)

    result = service.review_candidates([candidate])
    mysql_session.commit()

    assert result.accepted_count == 1
    assert result.decisions[0].project_id == existing_project.id
    assert mysql_session.scalar(select(Project.id).where(Project.slug == _slug(alias_name))) is None
    project = mysql_session.get(Project, existing_project.id)
    assert project is not None
    assert project.slug == _slug(canonical_name)
    assert project.canonical_name == canonical_name


def test_accepted_candidate_reuses_legacy_project_analysis_and_backfills_candidate_id(
    mysql_session: Session,
) -> None:
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier()),
        repository=SqlAlchemyDiscoveryRepository(mysql_session),
    )
    candidate = _verified_candidate(f"Legacy Project {uuid4().hex[:8]}")

    first = service.review_candidates([candidate])
    mysql_session.commit()
    project_id = first.decisions[0].project_id
    candidate_id = first.decisions[0].candidate_id
    analysis_id = first.decisions[0].analysis_id
    assert project_id is not None
    assert candidate_id is not None
    assert analysis_id is not None

    legacy_analysis = mysql_session.get(Analysis, analysis_id)
    assert legacy_analysis is not None
    legacy_analysis.candidate_id = None
    mysql_session.commit()

    second = service.review_candidates([candidate])
    mysql_session.commit()

    assert second.accepted_count == 1
    assert second.decisions[0].analysis_id == analysis_id
    assert _count(mysql_session, Analysis, Analysis.project_id == project_id) == 1
    assert _count(mysql_session, Analysis, Analysis.candidate_id == candidate_id) == 1
    assert mysql_session.get(Analysis, analysis_id).candidate_id == candidate_id


def test_sqlalchemy_public_reader_deduplicates_same_project_opportunity_across_runs(
    mysql_session: Session,
) -> None:
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier()),
        repository=SqlAlchemyDiscoveryRepository(mysql_session),
    )
    name = f"Duplicate Opportunity {uuid4().hex[:8]}"
    first = _verified_candidate_for_run(name, "20260622T120000Z")
    second = _verified_candidate_for_run(name, "20260622T140000Z")

    first_result = service.review_candidates([first])
    mysql_session.commit()
    second_result = service.review_candidates([second])
    mysql_session.commit()

    assert first_result.accepted_count == 1
    assert second_result.accepted_count == 1
    project_id = first_result.decisions[0].project_id
    assert project_id is not None
    assert _count(mysql_session, Opportunity, Opportunity.project_id == project_id) == 2

    reader = SqlAlchemyProjectReader(mysql_session)
    opportunities, total = reader.list_opportunities(page=1, page_size=20)

    matching = [item for item in opportunities if item.project_slug == _slug(name)]
    assert total >= 1
    assert len(matching) == 1
    assert matching[0].opportunity_type == "mining_reward"


def test_sqlalchemy_public_reader_separates_project_category_from_lifecycle_stage(
    mysql_session: Session,
) -> None:
    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier()),
        repository=SqlAlchemyDiscoveryRepository(mysql_session),
    )
    name = f"Mass Style Project {uuid4().hex[:8]}"
    result = service.review_candidates([_verified_candidate(name)])
    mysql_session.commit()
    project_id = result.decisions[0].project_id
    assert project_id is not None
    project = mysql_session.get(Project, project_id)
    assert project is not None
    project.category = "DeFi"
    mysql_session.commit()

    reader = SqlAlchemyProjectReader(mysql_session)
    detail = reader.get_project(project.slug)
    scores = reader.list_scores(project.slug)

    assert detail is not None
    assert detail.category == "DeFi"
    assert detail.opportunities[0].lifecycle_stage == "mainnet"
    assert scores is not None
    lifecycle_score = next(item for item in scores if item.dimension == "lifecycle_verification")
    assert "mainnet" in lifecycle_score.rationale
    assert "DeFi" not in lifecycle_score.rationale


def test_candidate_only_analysis_can_be_promoted_to_accepted_project(
    mysql_session: Session,
) -> None:
    rejecting_service = DiscoveryService(repository=SqlAlchemyDiscoveryRepository(mysql_session))
    accepting_service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier()),
        repository=SqlAlchemyDiscoveryRepository(mysql_session),
    )
    candidate = _verified_candidate(f"Promoted Project {uuid4().hex[:8]}")

    rejected = rejecting_service.review_candidates([candidate])
    mysql_session.commit()
    assert rejected.rejected_count == 1
    assert rejected.decisions[0].rejection_rule_id == "source_verification_failed"
    candidate_id = rejected.decisions[0].candidate_id
    analysis_id = rejected.decisions[0].analysis_id
    assert candidate_id is not None
    assert analysis_id is not None

    accepted = accepting_service.review_candidates([candidate])
    mysql_session.commit()

    assert accepted.accepted_count == 1
    assert accepted.decisions[0].candidate_id == candidate_id
    assert accepted.decisions[0].analysis_id == analysis_id
    project_id = accepted.decisions[0].project_id
    assert project_id is not None
    assert _count(mysql_session, Analysis, Analysis.candidate_id == candidate_id) == 1
    assert _count(mysql_session, Analysis, Analysis.project_id == project_id) == 1
    promoted = mysql_session.get(Analysis, analysis_id)
    assert promoted is not None
    assert promoted.project_id == project_id
    assert promoted.summary == "规则门禁已基于可追溯来源完成核验。"
    assert str(promoted.confidence) == "0.80"
    assert promoted.model_provider == "codex_agent"
    assert promoted.model_name == "gpt-5"
    assert promoted.input_hash == candidate.verification_audit["input_hash"]
    assert promoted.status == "complete"
    assert promoted.review_status == "agent_reviewed"
    assert promoted.result_json["verification_status"] == "verified"
    assert promoted.citations_json["evidence_urls"]


def test_rejected_retry_does_not_overwrite_existing_project_audit(
    mysql_session: Session,
) -> None:
    accepting_service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier()),
        repository=SqlAlchemyDiscoveryRepository(mysql_session),
    )
    rejecting_service = DiscoveryService(repository=SqlAlchemyDiscoveryRepository(mysql_session))
    candidate = _verified_candidate(f"Accepted Then Rejected {uuid4().hex[:8]}")

    accepted = accepting_service.review_candidates([candidate])
    mysql_session.commit()
    assert accepted.accepted_count == 1
    project_id = accepted.decisions[0].project_id
    candidate_id = accepted.decisions[0].candidate_id
    accepted_analysis_id = accepted.decisions[0].analysis_id
    assert project_id is not None
    assert candidate_id is not None
    assert accepted_analysis_id is not None

    rejected = rejecting_service.review_candidates([candidate])
    mysql_session.commit()

    assert rejected.rejected_count == 1
    assert rejected.decisions[0].analysis_id is None
    project = mysql_session.get(Project, project_id)
    assert project is not None
    assert project.verification_status == "verified"
    assert project.verification_audit_id == accepted_analysis_id
    accepted_audit = mysql_session.get(Analysis, accepted_analysis_id)
    assert accepted_audit is not None
    assert accepted_audit.project_id == project_id
    assert accepted_audit.result_json["verification_status"] == "verified"
    assert _count(mysql_session, Analysis, Analysis.candidate_id == candidate_id) == 1


def test_rejected_local_discovery_candidate_writes_candidate_audit_without_project(mysql_session: Session) -> None:
    service = DiscoveryService(repository=SqlAlchemyDiscoveryRepository(mysql_session))
    candidate = _verified_candidate(f"Only X {uuid4().hex[:8]}", evidence=[_x_evidence()])

    result = service.review_candidates([candidate])
    mysql_session.commit()

    assert result.accepted_count == 0
    assert result.rejected_count == 1
    candidate_id = mysql_session.scalar(
        select(ProjectCandidate.id).where(ProjectCandidate.raw_name == candidate.name)
    )
    assert candidate_id is not None
    assert _count(mysql_session, Analysis, Analysis.candidate_id == candidate_id) == 1
    assert mysql_session.scalar(select(Project.id).where(Project.slug == _slug(candidate.name))) is None


def test_raw_discovery_candidate_writes_candidate_once_without_promoting_project(mysql_session: Session) -> None:
    repository = SqlAlchemyDiscoveryRepository(mysql_session)
    candidate = RawDiscoveryCandidate(
        name=f"Raw Forum Project {uuid4().hex[:8]}",
        source="public_bitcointalk_altcoins",
        run_id="20260624T020000Z",
        idempotency_key="bitcointalk-topic-5588001",
        evidence=[
            DiscoveryEvidence(
                source_url="https://bitcointalk.org/index.php?topic=5588001.0",
                quote_text="[ANN] Raw Forum Project - CPU PoW launch",
                source_type="bitcointalk_altcoin_announcement",
                supports_fact="candidate_project",
                access_status="candidate_only",
                claim="Bitcointalk 发现候选主题，等待 AI 核验。",
                captured_at="2026-06-24T02:00:00Z",
            )
        ],
        metadata={"topic_created_at": "2026-06-24T01:58:00Z", "mining_signal": True},
    )

    first = repository.record_raw_candidates([candidate])
    second = repository.record_raw_candidates([candidate])
    mysql_session.commit()

    assert first.persisted_count == 1
    assert second.persisted_count == 1
    rows = mysql_session.scalars(select(ProjectCandidate).where(ProjectCandidate.raw_name == candidate.name)).all()
    assert len(rows) == 1
    row = rows[0]
    assert row.decision_status == "pending_ai_review"
    assert row.platform == "public_bitcointalk_altcoins"
    assert row.candidate_url == "https://bitcointalk.org/index.php?topic=5588001.0"
    assert row.metadata_json["run_id"] == "20260624T020000Z"
    assert row.metadata_json["raw_candidate"]["metadata"]["mining_signal"] is True
    assert mysql_session.scalar(select(Project.id).where(Project.slug == _slug(candidate.name))) is None


def test_verified_candidate_promotes_existing_pending_raw_candidate(mysql_session: Session) -> None:
    repository = SqlAlchemyDiscoveryRepository(mysql_session)
    raw = RawDiscoveryCandidate(
        name=f"Pending Promote {uuid4().hex[:8]}",
        source="public_airdrops_io",
        run_id="20260624T020000Z",
        idempotency_key=f"airdrop-pending-promote-{uuid4().hex[:8]}",
        evidence=[
            DiscoveryEvidence(
                source_url="https://airdrops.example.invalid/pending-promote",
                quote_text="Pending Promote candidate from an airdrop source.",
                source_type="airdrops_io",
                supports_fact="airdrop_program",
                access_status="candidate_only",
                claim="聚合站发现候选，等待官方来源核验。",
                captured_at="2026-06-24T02:00:00Z",
            )
        ],
    )
    raw_result = repository.record_raw_candidates([raw])
    mysql_session.commit()
    pending_id = raw_result.candidates[0].candidate_id

    service = DiscoveryService(
        ai_verifier=EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier()),
        repository=SqlAlchemyDiscoveryRepository(mysql_session),
    )
    verified = _verified_candidate_for_run(raw.name, "20260624T030000Z")
    verified.idempotency_key = f"verified-{_slug(raw.name)}-20260624T030000Z"
    result = service.review_candidates([verified])
    mysql_session.commit()

    assert result.accepted_count == 1
    rows = mysql_session.scalars(select(ProjectCandidate).where(ProjectCandidate.normalized_name == _slug(raw.name))).all()
    assert len(rows) == 1
    assert rows[0].id == pending_id
    assert rows[0].decision_status == "verified"
    assert rows[0].project_id == result.decisions[0].project_id


def test_pending_queue_resolves_candidate_when_verified_project_already_exists(mysql_session: Session) -> None:
    repository = SqlAlchemyDiscoveryRepository(mysql_session)
    name = f"Already Verified Pending {uuid4().hex[:8]}"
    project = Project(
        slug=_slug(name),
        canonical_name=name,
        verification_status="verified",
        status="active",
    )
    mysql_session.add(project)
    mysql_session.flush()
    pending = ProjectCandidate(
        candidate_fingerprint=hashlib.sha256(f"pending-{name}".encode()).hexdigest(),
        raw_name=name,
        normalized_name=_slug(name),
        platform="public_airdrops_io",
        decision_status="pending_ai_review",
        metadata_json={"run_id": "20260624T040000Z"},
    )
    mysql_session.add(pending)
    mysql_session.commit()

    queue = repository.list_pending_raw_candidates(limit=50)
    mysql_session.commit()

    assert queue.total == 0
    mysql_session.refresh(pending)
    assert pending.project_id == project.id
    assert pending.decision_status == "verified"
    assert pending.metadata_json["resolved_by_existing_verified_project_id"] == project.id


def _verified_candidate(name: str, evidence: list[DiscoveryEvidence] | None = None) -> CandidateProject:
    return _verified_candidate_for_run(name, "20260622T120000Z", evidence=evidence)


def _verified_candidate_for_run(
    name: str,
    run_id: str,
    evidence: list[DiscoveryEvidence] | None = None,
) -> CandidateProject:
    candidate = CandidateProject(
        name=name,
        source="local_verified_discovery",
        run_id=run_id,
        idempotency_key=f"{_slug(name)}-{run_id}",
        verification_method="local_agent_cross_source_review",
        evidence=evidence or [
            _x_evidence(),
            DiscoveryEvidence(
                source_url=f"https://docs.example.invalid/{_slug(name)}",
                quote_text="Official docs confirm the project exists.",
                source_type="official_docs",
                supports_fact="project_exists",
                access_status="accessible",
                claim="官方文档确认项目存在。",
                captured_at="2026-06-22T12:00:00Z",
            ),
            DiscoveryEvidence(
                source_url=f"https://docs.example.invalid/{_slug(name)}/mainnet",
                quote_text="Mainnet is live.",
                source_type="official_docs",
                supports_fact="mainnet_status",
                access_status="accessible",
                claim="官方文档确认主网已上线。",
                captured_at="2026-06-22T12:00:00Z",
            ),
            DiscoveryEvidence(
                source_url=f"https://docs.example.invalid/{_slug(name)}/network",
                quote_text="Chain ID is 4326.",
                source_type="official_docs",
                supports_fact="network_params",
                access_status="accessible",
                claim="官方文档确认网络参数。",
                captured_at="2026-06-22T12:00:00Z",
            ),
            DiscoveryEvidence(
                source_url=f"https://docs.example.invalid/{_slug(name)}/risk",
                quote_text="RPC endpoints are rate limited.",
                source_type="official_docs",
                supports_fact="risk_assessment",
                access_status="accessible",
                claim="官方文档提示 RPC 限流风险。",
                captured_at="2026-06-22T12:00:00Z",
            ),
        ],
    )
    return candidate.model_copy(
        update={
            "verification_audit": {
                "provider": "codex_agent",
                "model": "gpt-5",
                "started_at": "2026-06-22T12:00:00Z",
                "completed_at": "2026-06-22T12:00:10Z",
                "input_hash": _input_hash(candidate),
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
        }
    )


def _x_evidence() -> DiscoveryEvidence:
    return DiscoveryEvidence(
        source_url="https://x.com/example/status/1",
        quote_text="X post mentions this project.",
        source_type="x",
        supports_fact="project_exists",
        access_status="accessible",
        claim="X 帖子提到项目。",
        captured_at="2026-06-22T12:00:00Z",
    )


def _slug(value: str) -> str:
    return value.lower().replace(" ", "-")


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


class StaticEvidenceSourceVerifier:
    def verify(self, evidence: DiscoveryEvidence) -> EvidenceSourceCheck:
        return EvidenceSourceCheck(status="verified", reason="测试注入的已复核来源。", content_hash="c" * 64)


def _count(session: Session, model, where_clause) -> int:
    return session.scalar(select(func.count()).select_from(model).where(where_clause)) or 0
