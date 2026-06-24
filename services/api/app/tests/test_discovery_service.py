import hashlib
import json
import threading
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from app.services.discovery_service import (
    CandidateProject,
    DiscoveryEvidence,
    DiscoveryService,
    EvidenceSourceCheck,
    EvidenceBasedAiVerifier,
    InMemoryDiscoveryRepository,
    RawDiscoveryCandidate,
    ScriptDiscoveryProvider,
    UrlContentEvidenceSourceVerifier,
    VerificationDecision,
    _pending_candidate_priority,
    _primary_project_profile_source_url,
    _project_summary_from_evidence,
    _verified_project_slug_candidates_for_pending,
    _x_handle_from_evidence,
)


def _audit(**overrides):
    value = {
        "provider": "codex_agent",
        "model": "gpt-5",
        "started_at": "2026-06-22T12:00:00Z",
        "completed_at": "2026-06-22T12:00:10Z",
        "input_hash": "a" * 64,
        "decision_json": {
            "decision": "verified",
            "lifecycle_stage": "unknown",
            "tracking_decision": "watch",
            "risk_flags": [],
            "reason": "cross-source verified",
        },
        "degradation_status": "none",
        "run_id": "20260622T120000Z",
    }
    value.update(overrides)
    return value


def _candidate(evidence: list[DiscoveryEvidence], **overrides) -> CandidateProject:
    run_id = overrides.get("run_id", "20260622T120000Z")
    value = {
        "name": "Example Project",
        "source": "x_local_collector",
        "run_id": run_id,
        "idempotency_key": "example-project",
        "verification_method": "local_agent_cross_source_review",
        "verification_audit": _audit(run_id=run_id),
        "evidence": evidence,
    }
    value.update(overrides)
    if value.get("verification_audit") and value["verification_audit"].get("input_hash") == "a" * 64:
        value["verification_audit"]["input_hash"] = _expected_input_hash(value)
    return CandidateProject(**value)


def _x_evidence(**overrides) -> DiscoveryEvidence:
    value = {
        "source_url": "https://x.com/example/status/1",
        "quote_text": "Example Project announces a campaign.",
        "source_type": "x",
        "supports_fact": "project_exists",
        "access_status": "accessible",
        "claim": "X 账号提到项目存在。",
        "captured_at": datetime(2026, 6, 22, 12, 0, tzinfo=UTC),
    }
    value.update(overrides)
    return DiscoveryEvidence(**value)


def _non_x_evidence(**overrides) -> DiscoveryEvidence:
    value = {
        "source_url": "https://docs.example.invalid/example-project",
        "quote_text": "Official docs confirm Example Project exists.",
        "source_type": "official_docs",
        "supports_fact": "project_exists",
        "access_status": "accessible",
        "claim": "官方文档确认项目存在。",
        "captured_at": datetime(2026, 6, 22, 12, 0, tzinfo=UTC),
    }
    value.update(overrides)
    return DiscoveryEvidence(**value)


class StaticScriptProvider(ScriptDiscoveryProvider):
    def __init__(self, candidates: list[CandidateProject]) -> None:
        self.candidates = candidates

    def discover(self) -> list[CandidateProject]:
        return self.candidates


class StaticAiVerifier:
    def __init__(self, decisions: list[VerificationDecision]) -> None:
        self.decisions = decisions
        self.reviewed: list[CandidateProject] = []

    def verify(self, candidate: CandidateProject) -> VerificationDecision:
        self.reviewed.append(candidate)
        return self.decisions.pop(0)


class StaticEvidenceSourceVerifier:
    def verify(self, evidence: DiscoveryEvidence) -> EvidenceSourceCheck:
        return EvidenceSourceCheck(
            status="verified",
            reason="测试注入的已复核来源。",
            content_hash="c" * 64,
        )


def _source_verified_verifier() -> EvidenceBasedAiVerifier:
    return EvidenceBasedAiVerifier(evidence_source_verifier=StaticEvidenceSourceVerifier())


def test_in_memory_repository_records_raw_candidates_as_pending_ai_review() -> None:
    repository = InMemoryDiscoveryRepository()
    result = repository.record_raw_candidates([
        RawDiscoveryCandidate(
            name="Forum PoW Project",
            source="public_bitcointalk_altcoins",
            run_id="20260624T020000Z",
            idempotency_key="bitcointalk-topic-5588001",
            evidence=[
                DiscoveryEvidence(
                    source_url="https://bitcointalk.org/index.php?topic=5588001.0",
                    quote_text="[ANN] Forum PoW Project - CPU mining",
                    source_type="bitcointalk_altcoin_announcement",
                    supports_fact="candidate_project",
                    access_status="candidate_only",
                    claim="论坛主题发现候选项目。",
                )
            ],
        )
    ])

    assert result.discovered_count == 1
    assert result.persisted_count == 1
    assert result.candidates[0].name == "Forum PoW Project"
    assert result.candidates[0].decision_status == "pending_ai_review"
    assert result.candidates[0].candidate_id is not None


def test_pending_queue_rotates_exported_candidates_in_memory() -> None:
    repository = InMemoryDiscoveryRepository()
    repository.record_raw_candidates([
        RawDiscoveryCandidate(name="Queue Rotate A", source="public_airdrops_io", run_id="20260624T060000Z"),
        RawDiscoveryCandidate(name="Queue Rotate B", source="public_airdrops_io", run_id="20260624T060000Z"),
        RawDiscoveryCandidate(name="Queue Rotate C", source="public_airdrops_io", run_id="20260624T060000Z"),
    ])
    base_time = datetime(2026, 6, 23, 6, 0, tzinfo=UTC)
    for index, item in enumerate(repository.raw_candidates):
        item.updated_at = base_time + timedelta(seconds=index)

    first = repository.list_pending_raw_candidates(limit=2)
    second = repository.list_pending_raw_candidates(limit=2)

    assert [item.raw_name for item in first.candidates] == ["Queue Rotate A", "Queue Rotate B"]
    assert second.candidates[0].raw_name == "Queue Rotate C"


def test_project_profile_fields_are_promoted_from_verified_evidence() -> None:
    evidence = [
        _x_evidence(source_url="https://x.com/ProfileProject/status/1"),
        _non_x_evidence(
            source_url="https://docs.example.invalid/profile-project",
            supports_fact="project_exists",
            claim="官方文档确认 Profile Project 是 DeFi 收益协议。",
            quote_text="Profile Project is a DeFi yield protocol.",
        ),
        _non_x_evidence(
            source_url="https://docs.example.invalid/profile-project/mining",
            supports_fact="mining_reward",
            claim="官方文档确认挖矿奖励。",
        ),
    ]

    assert _project_summary_from_evidence(evidence) == "官方文档确认 Profile Project 是 DeFi 收益协议。"
    assert _primary_project_profile_source_url(evidence) == "https://docs.example.invalid/profile-project"
    assert _x_handle_from_evidence(evidence) == "@ProfileProject"


def test_pending_candidate_slug_candidates_include_domain_like_project_alias() -> None:
    assert _verified_project_slug_candidates_for_pending("worm.wtf", "worm-wtf") == ["worm-wtf", "worm"]
    assert _verified_project_slug_candidates_for_pending("Arcium (Elusiv)", "arcium-elusiv") == [
        "arcium-elusiv",
        "arcium",
        "elusiv",
    ]
    assert _verified_project_slug_candidates_for_pending("Base", "base") == ["base"]


def test_pending_candidate_priority_prefers_actionable_early_opportunity_signals() -> None:
    class Row:
        def __init__(self, raw_name: str, platform: str, metadata_json: dict) -> None:
            self.raw_name = raw_name
            self.platform = platform
            self.metadata_json = metadata_json

    generic_mainnet = Row(
        "Generic Mainnet DEX",
        "public_dropstab_activities",
        {
            "raw_candidate": {
                "name": "Generic Mainnet DEX",
                "source": "public_dropstab_activities",
                "evidence": [
                    {
                        "quote_text": "Generic Mainnet DEX launches a mainnet market.",
                        "supports_fact": "mainnet_status",
                    }
                ],
            }
        },
    )
    actionable_testnet = Row(
        "Early Testnet Rewards",
        "public_airdrops_io",
        {
            "raw_candidate": {
                "name": "Early Testnet Rewards",
                "source": "public_airdrops_io",
                "evidence": [
                    {
                        "quote_text": "Join the testnet points rewards campaign.",
                        "supports_fact": "testnet_task",
                    }
                ],
                "metadata": {"opportunity_type": "airdrop"},
            }
        },
    )
    pow_forum = Row(
        "Forum PoW Project",
        "public_bitcointalk_altcoins",
        {
            "raw_candidate": {
                "name": "Forum PoW Project",
                "source": "public_bitcointalk_altcoins",
                "evidence": [
                    {
                        "quote_text": "[ANN] Forum PoW Project - CPU/GPU mining fair launch",
                        "supports_fact": "candidate_project",
                    }
                ],
                "metadata": {"mining_signal": True, "topic_created_at": "2026-06-23T10:00:00Z"},
            }
        },
    )

    assert _pending_candidate_priority(actionable_testnet) < _pending_candidate_priority(generic_mainnet)
    assert _pending_candidate_priority(pow_forum) < _pending_candidate_priority(generic_mainnet)


def test_pending_candidate_priority_prefers_codex_requested_candidates() -> None:
    class Row:
        def __init__(self, metadata_json: dict) -> None:
            self.raw_name = "Generic Mainnet DEX"
            self.platform = "public_dropstab_activities"
            self.metadata_json = metadata_json

    normal = Row({"raw_candidate": {"name": "Generic Mainnet DEX", "source": "public_dropstab_activities"}})
    requested = Row({
        "codex_review_priority": True,
        "raw_candidate": {"name": "Generic Mainnet DEX", "source": "public_dropstab_activities"},
    })

    assert _pending_candidate_priority(requested) < _pending_candidate_priority(normal)


def test_discovery_run_rejects_unverified_script_candidates() -> None:
    candidate = CandidateProject(
        name="ScriptOnly",
        source="browser_search",
        evidence=[DiscoveryEvidence(source_url=None, quote_text="Script found a possible project.")],
    )
    repository = InMemoryDiscoveryRepository()
    verifier = StaticAiVerifier(
        [
            VerificationDecision(
                project_name="ScriptOnly",
                verification_status="unverified",
                should_continue=False,
                lifecycle_stage="unknown",
                reason="没有可验证来源。",
            )
        ]
    )
    service = DiscoveryService(
        script_provider=StaticScriptProvider([candidate]),
        ai_verifier=verifier,
        repository=repository,
    )

    result = service.run_once()

    assert result.discovered_count == 1
    assert result.accepted_count == 0
    assert result.rejected_count == 1
    assert repository.accepted_projects == []
    assert verifier.reviewed == [candidate]


def test_discovery_run_accepts_only_ai_verified_projects() -> None:
    candidate = CandidateProject(
        name="VerifiedMainnet",
        source="browser_search",
        evidence=[
                DiscoveryEvidence(
                    source_url="https://example.invalid/official-docs",
                    quote_text="Official docs say VerifiedMainnet public mainnet is live.",
                    captured_at=datetime(2026, 6, 22, 12, 0, tzinfo=UTC),
                )
            ],
    )
    repository = InMemoryDiscoveryRepository()
    service = DiscoveryService(
        script_provider=StaticScriptProvider([candidate]),
        ai_verifier=StaticAiVerifier(
            [
                VerificationDecision(
                    project_name="VerifiedMainnet",
                    verification_status="verified",
                    should_continue=True,
                    lifecycle_stage="mainnet",
                    reason="官方文档可验证。",
                    verified_source_url="https://example.invalid/official-docs",
                )
            ]
        ),
        repository=repository,
    )

    result = service.run_once()

    assert result.accepted_count == 1
    assert result.rejected_count == 0
    assert repository.accepted_projects[0].canonical_name == "VerifiedMainnet"
    assert repository.accepted_projects[0].category == "mainnet"
    assert repository.accepted_projects[0].recommendation == "watch"
    assert repository.accepted_projects[0].is_seed is False


def test_x_local_candidate_is_rejected_until_cross_source_verification() -> None:
    candidate = CandidateProject(
        name="@example_project",
        source="x_local_collector",
        evidence=[
            DiscoveryEvidence(
                source_url="https://x.com/example_project/status/1",
                quote_text="Example project says testnet tasks may be coming soon.",
                captured_at=datetime(2026, 6, 22, 12, 0, tzinfo=UTC),
            )
        ],
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.should_continue is False
    assert decision.lifecycle_stage == "unknown"
    assert "X/Twitter" in decision.reason


def test_x_local_candidate_is_accepted_after_cross_source_verification() -> None:
    candidate = _candidate(
        [
            _x_evidence(quote_text="Example Project announces a mainnet ecosystem campaign."),
            _non_x_evidence(supports_fact="project_exists"),
            _non_x_evidence(
                source_url="https://docs.example.invalid/example-project/mainnet",
                quote_text="Official docs confirm Example Project mainnet is live.",
                supports_fact="mainnet_status",
                claim="官方文档确认 Example Project 主网已上线。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/example-project/network",
                quote_text="Chain ID is 4326.",
                supports_fact="network_params",
                claim="官方文档确认网络参数。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/example-project/risk",
                quote_text="RPC endpoints are rate limited.",
                supports_fact="risk_assessment",
                claim="官方文档提示 RPC 限流风险。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/example-project/incentives",
                quote_text="The mainnet ecosystem campaign has verified reward tasks.",
                supports_fact="incentive_program",
                claim="官方文档确认主网激励活动。",
            ),
        ],
        verification_audit=_audit(
            decision_json={
                "decision": "verified",
                "lifecycle_stage": "mainnet",
                "primary_chain": "Ethereum L2",
                "risk_level": "medium",
                "current_score": 72,
                "score_status": "scored",
                "tracking_decision": "track",
                "risk_flags": ["rpc_rate_limited"],
                "reason": "cross-source profile verified",
            }
        ),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "verified"
    assert decision.should_continue is True
    assert decision.lifecycle_stage == "mainnet"
    assert decision.verified_source_url == "https://docs.example.invalid/example-project/incentives"


def test_verified_testnet_opportunity_uses_testnet_lifecycle() -> None:
    candidate = _candidate(
        [
            _non_x_evidence(
                source_url="https://docs.example.invalid/testnet/project",
                quote_text="Casper Network introduces a Testnet Rewards Program.",
                supports_fact="project_exists",
                claim="官方来源确认测试网奖励计划存在。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/testnet/status",
                quote_text="The Testnet Rewards Program is active.",
                supports_fact="testnet_status",
                claim="官方来源确认测试网奖励计划仍在进行。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/testnet/chain",
                quote_text="The program runs on Casper Testnet.",
                supports_fact="chain_status",
                claim="官方来源确认机会对应 Casper Testnet。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/testnet/risk",
                quote_text="Validators can be disqualified for malicious behavior.",
                supports_fact="risk_assessment",
                claim="官方来源确认违规会导致资格风险。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/testnet/reward",
                quote_text="Validators maintaining standard nodes are eligible for rewards.",
                supports_fact="incentive_program",
                claim="官方来源确认验证者奖励机会。",
            ),
        ],
        verification_audit=_audit(
            decision_json={
                "decision": "verified",
                "lifecycle_stage": "testnet",
                "primary_chain": "Casper Testnet",
                "risk_level": "medium",
                "current_score": 76,
                "score_status": "verified",
                "tracking_decision": "track",
                "risk_flags": ["validator_disqualification"],
                "reason": "testnet opportunity verified",
            }
        ),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "verified"
    assert decision.lifecycle_stage == "testnet"
    assert decision.tracking_decision == "track"


def test_verified_opportunity_uses_ai_canonical_project_name_not_campaign_title() -> None:
    candidate = _candidate(
        [
            _non_x_evidence(
                source_url="https://docs.example.invalid/casper/program",
                quote_text="Casper Network introduces a Testnet Rewards Program.",
                supports_fact="project_exists",
                claim="官方来源确认 Casper Network 存在测试网奖励活动。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/casper/status",
                quote_text="The Casper Network Testnet Rewards Program is active.",
                supports_fact="testnet_status",
                claim="官方来源确认 Casper 测试网奖励活动仍在进行。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/casper/chain",
                quote_text="The rewards program runs on Casper Testnet.",
                supports_fact="chain_status",
                claim="官方来源确认机会对应 Casper Testnet。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/casper/risk",
                quote_text="Validators can be disqualified for malicious behavior.",
                supports_fact="risk_assessment",
                claim="官方来源确认违规会导致资格风险。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/casper/reward",
                quote_text="Validators maintaining standard nodes are eligible for rewards.",
                supports_fact="incentive_program",
                claim="官方来源确认验证者奖励机会。",
            ),
        ],
        name="Casper Network Testnet Rewards Program",
        verification_audit=_audit(
            decision_json={
                "decision": "verified",
                "project_name": "Casper Network",
                "opportunity_title": "Testnet Rewards Program",
                "lifecycle_stage": "testnet",
                "primary_chain": "Casper Testnet",
                "risk_level": "medium",
                "current_score": 76,
                "score_status": "verified",
                "tracking_decision": "track",
                "risk_flags": ["validator_disqualification"],
                "reason": "testnet opportunity verified",
            }
        ),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "verified"
    assert decision.project_name == "Casper Network"


def test_server_rejects_campaign_title_without_ai_canonical_project_name() -> None:
    candidate = _candidate(
        [
            _non_x_evidence(
                source_url="https://docs.example.invalid/casper/program",
                quote_text="Casper Network introduces a Testnet Rewards Program.",
                supports_fact="project_exists",
                claim="官方来源确认 Casper Network 存在测试网奖励活动。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/casper/status",
                quote_text="The Casper Network Testnet Rewards Program is active.",
                supports_fact="testnet_status",
                claim="官方来源确认 Casper 测试网奖励活动仍在进行。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/casper/chain",
                quote_text="The rewards program runs on Casper Testnet.",
                supports_fact="chain_status",
                claim="官方来源确认机会对应 Casper Testnet。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/casper/risk",
                quote_text="Validators can be disqualified for malicious behavior.",
                supports_fact="risk_assessment",
                claim="官方来源确认违规会导致资格风险。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/casper/reward",
                quote_text="Validators maintaining standard nodes are eligible for rewards.",
                supports_fact="incentive_program",
                claim="官方来源确认验证者奖励机会。",
            ),
        ],
        name="Casper Network Testnet Rewards Program",
        verification_audit=_audit(
            decision_json={
                "decision": "verified",
                "lifecycle_stage": "testnet",
                "primary_chain": "Casper Testnet",
                "risk_level": "medium",
                "current_score": 76,
                "score_status": "verified",
                "tracking_decision": "track",
                "risk_flags": ["validator_disqualification"],
                "reason": "testnet opportunity verified",
            }
        ),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.rejection_rule_id == "campaign_title_without_canonical_project_name"


def test_verified_candidate_requires_non_x_accessible_evidence_and_audit() -> None:
    candidate = _candidate([_x_evidence()])

    decision = EvidenceBasedAiVerifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.should_continue is False
    assert decision.rejection_rule_id == "x_only"


def test_default_server_verification_rejects_fake_non_x_url_even_with_valid_audit() -> None:
    candidate = _candidate([_x_evidence(), _non_x_evidence()])

    decision = EvidenceBasedAiVerifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.rejection_rule_id == "source_verification_failed"


def test_special_fact_decision_requires_server_verified_source() -> None:
    candidate = _candidate([
        _x_evidence(),
        _non_x_evidence(supports_fact="testnet_status", claim="官方文档称项目仍处于测试网。"),
        _non_x_evidence(
            source_url="https://docs.example.invalid/mainnet",
            supports_fact="mainnet_status",
            quote_text="Mainnet is live.",
            claim="官方文档确认主网已上线。",
        ),
    ])

    decision = EvidenceBasedAiVerifier().verify(candidate)

    assert decision.rejection_rule_id == "source_verification_failed"
    assert decision.tracking_decision is None


def test_default_source_verifier_matches_accessible_content(monkeypatch) -> None:
    server = _start_http_server({"GET /source": (200, {}, "Official docs confirm Example Project exists.")})
    monkeypatch.setattr("app.services.discovery_service._is_blocked_source_host", lambda hostname: False)
    try:
        check = UrlContentEvidenceSourceVerifier().verify(
            DiscoveryEvidence(
                source_url=f"http://127.0.0.1:{server.server_port}/source",
                quote_text="Official docs confirm Example Project exists.",
                captured_at=datetime(2026, 6, 22, 12, 0, tzinfo=UTC),
            )
        )
    finally:
        server.shutdown()
        server.server_close()

    assert check.status == "verified"


def test_source_verifier_matches_readable_quote_when_html_splits_text(monkeypatch) -> None:
    server = _start_http_server({"GET /source": (200, {}, "<p>Official docs confirm <a>Example Project</a> exists.</p>")})
    monkeypatch.setattr("app.services.discovery_service._is_blocked_source_host", lambda hostname: False)
    try:
        check = UrlContentEvidenceSourceVerifier().verify(
            DiscoveryEvidence(
                source_url=f"http://127.0.0.1:{server.server_port}/source",
                quote_text="Official docs confirm Example Project exists.",
                captured_at=datetime(2026, 6, 22, 12, 0, tzinfo=UTC),
            )
        )
    finally:
        server.shutdown()
        server.server_close()

    assert check.status == "verified"


def test_source_verifier_reuses_content_for_multiple_claims_on_same_url(monkeypatch) -> None:
    server = _start_http_server({"GET /source": (200, {}, "Project exists. Testnet rewards are active.")})
    monkeypatch.setattr("app.services.discovery_service._is_blocked_source_host", lambda hostname: False)
    verifier = UrlContentEvidenceSourceVerifier()
    try:
        first = verifier.verify(
            DiscoveryEvidence(
                source_url=f"http://127.0.0.1:{server.server_port}/source",
                quote_text="Project exists.",
                captured_at=datetime(2026, 6, 22, 12, 0, tzinfo=UTC),
            )
        )
        second = verifier.verify(
            DiscoveryEvidence(
                source_url=f"http://127.0.0.1:{server.server_port}/source",
                quote_text="Testnet rewards are active.",
                captured_at=datetime(2026, 6, 22, 12, 0, tzinfo=UTC),
            )
        )
    finally:
        server.shutdown()
        server.server_close()

    assert first.status == "verified"
    assert second.status == "verified"
    assert server.request_counts["GET /source"] == 1


def test_source_verifier_reuses_source_failure_for_multiple_claims_on_same_url(monkeypatch) -> None:
    server = _start_http_server({"GET /source": (503, {}, "temporarily unavailable")})
    monkeypatch.setattr("app.services.discovery_service._is_blocked_source_host", lambda hostname: False)
    verifier = UrlContentEvidenceSourceVerifier()
    try:
        first = verifier.verify(
            DiscoveryEvidence(
                source_url=f"http://127.0.0.1:{server.server_port}/source",
                quote_text="Project exists.",
                captured_at=datetime(2026, 6, 22, 12, 0, tzinfo=UTC),
            )
        )
        second = verifier.verify(
            DiscoveryEvidence(
                source_url=f"http://127.0.0.1:{server.server_port}/source",
                quote_text="Testnet rewards are active.",
                captured_at=datetime(2026, 6, 22, 12, 0, tzinfo=UTC),
            )
        )
    finally:
        server.shutdown()
        server.server_close()

    assert first.status == "rejected"
    assert second.status == "rejected"
    assert first.reason == second.reason
    assert server.request_counts["GET /source"] == 1


def test_source_verifier_rejects_redirect_without_following(monkeypatch) -> None:
    server = _start_http_server({"GET /redirect": (302, {"Location": "http://127.0.0.1:1/private"}, "")})
    monkeypatch.setattr("app.services.discovery_service._is_blocked_source_host", lambda hostname: False)
    try:
        check = UrlContentEvidenceSourceVerifier().verify(
            DiscoveryEvidence(
                source_url=f"http://127.0.0.1:{server.server_port}/redirect",
                quote_text="private",
                captured_at=datetime(2026, 6, 22, 12, 0, tzinfo=UTC),
            )
        )
    finally:
        server.shutdown()
        server.server_close()

    assert check.status == "rejected"
    assert "重定向" in check.reason


def test_missing_captured_at_is_rejected_instead_of_defaulting_to_now() -> None:
    candidate = _candidate([_x_evidence(), _non_x_evidence(captured_at=None)])

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.rejection_rule_id == "incomplete_evidence"


def test_local_agent_verification_rejects_missing_audit() -> None:
    candidate = _candidate([_x_evidence(), _non_x_evidence()], verification_audit=None)

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.rejection_rule_id == "missing_ai_audit"


def test_local_agent_verification_rejects_disabled_audit_provider() -> None:
    candidate = _candidate(
        [_x_evidence(), _non_x_evidence()],
        verification_audit=_audit(provider="disabled"),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.rejection_rule_id == "invalid_ai_audit"


def test_local_agent_verification_rejects_audit_with_wrong_input_hash() -> None:
    candidate = _candidate(
        [_x_evidence(), _non_x_evidence()],
        verification_audit=_audit(input_hash="b" * 64),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.rejection_rule_id == "invalid_ai_audit"


def test_local_agent_verification_rejects_audit_with_mismatched_run_id() -> None:
    candidate = _candidate(
        [_x_evidence(), _non_x_evidence()],
        verification_audit=_audit(run_id="20260622T130000Z"),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.rejection_rule_id == "invalid_ai_audit"


def test_local_agent_verification_rejects_audit_without_verified_decision() -> None:
    candidate = _candidate(
        [_x_evidence(), _non_x_evidence()],
        verification_audit=_audit(decision_json={"decision": "watch", "lifecycle_stage": "unknown", "tracking_decision": "watch", "risk_flags": [], "reason": "not verified"}),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.rejection_rule_id == "invalid_ai_audit"


def test_rules_verification_does_not_publish_verified_when_server_ai_disabled() -> None:
    candidate = _candidate(
        [_x_evidence(), _non_x_evidence()],
        verification_method="rules_cross_source_review",
        verification_audit=None,
    )

    decision = EvidenceBasedAiVerifier(server_ai_provider="disabled").verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.rejection_rule_id == "server_ai_disabled"
    assert "AI 已" not in decision.reason
    assert "服务器 AI" not in decision.reason


def test_non_x_evidence_missing_required_fields_is_rejected() -> None:
    candidate = _candidate([_x_evidence(), _non_x_evidence(claim="")])

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.rejection_rule_id == "incomplete_evidence"


def test_non_x_unavailable_evidence_is_rejected() -> None:
    candidate = _candidate([_x_evidence(), _non_x_evidence(access_status="unavailable")])

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "unverified"
    assert decision.rejection_rule_id == "no_accessible_non_x_evidence"


def test_project_exists_only_evidence_is_accepted_as_verified_profile_stub() -> None:
    candidate = _candidate([_x_evidence(), _non_x_evidence()])

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "verified"
    assert decision.should_continue is True
    assert decision.lifecycle_stage == "unknown"
    assert decision.primary_chain is None
    assert decision.current_score is None
    assert decision.tracking_decision == "watch"


def test_complete_project_profile_is_accepted_with_structured_fields() -> None:
    candidate = _candidate(
        [
            _x_evidence(),
            _non_x_evidence(supports_fact="project_exists"),
            _non_x_evidence(
                source_url="https://docs.example.invalid/mainnet",
                supports_fact="mainnet_status",
                quote_text="Mainnet is live.",
                claim="官方文档确认主网已上线。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/network",
                supports_fact="network_params",
                quote_text="Chain ID is 4326 on an Ethereum L2 network.",
                claim="官方文档确认网络参数。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/risk",
                supports_fact="risk_assessment",
                quote_text="RPC endpoints are rate limited and may change.",
                claim="官方文档提示 RPC 有限流和变更风险。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/mining",
                supports_fact="mining_reward",
                quote_text="Users can mine protocol rewards on mainnet.",
                claim="官方文档确认主网挖矿奖励。",
            ),
        ],
        verification_audit=_audit(
            decision_json={
                "decision": "verified",
                "lifecycle_stage": "mainnet",
                "primary_chain": "Ethereum L2",
                "risk_level": "medium",
                "current_score": 72,
                "score_status": "scored",
                "tracking_decision": "track",
                "risk_flags": ["rpc_rate_limited"],
                "reason": "official profile evidence complete",
            }
        ),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "verified"
    assert decision.should_continue is True
    assert decision.lifecycle_stage == "mainnet"
    assert decision.primary_chain == "Ethereum L2"
    assert decision.risk_level == "medium"
    assert decision.current_score == 72


def test_scheduled_mainnet_launch_profile_keeps_prelaunch_lifecycle_until_live() -> None:
    candidate = _candidate(
        [
            _x_evidence(),
            _non_x_evidence(supports_fact="project_exists"),
            _non_x_evidence(
                source_url="https://docs.example.invalid/mainnet",
                supports_fact="mainnet_status",
                quote_text="MAINNET LAUNCH 01 July 2026 · 00:00 UTC",
                claim="官方确认主网启动时间已排期，当前不能当作已上线主网。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/network",
                supports_fact="chain_status",
                quote_text="Generic GPU Chain is secured by GPU-focused Proof-of-Work.",
                claim="官方确认 PoW 链状态。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/risk",
                supports_fact="risk_assessment",
                quote_text="Development funding is distributed transparently through an additional 2 coins per block.",
                claim="官方披露开发资金释放机制。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/mining",
                supports_fact="mining_program",
                quote_text="WarpMiner is the official mining software for Generic GPU Chain.",
                claim="官方确认挖矿参与方向。",
            ),
        ],
        verification_audit=_audit(
            decision_json={
                "decision": "verified",
                "lifecycle_stage": "prelaunch",
                "primary_chain": "Generic GPU Chain / EVM",
                "risk_level": "high",
                "current_score": 68,
                "score_status": "verified",
                "tracking_decision": "watch",
                "risk_flags": ["scheduled_mainnet_launch"],
                "reason": "官方主网启动已排期，按启动前挖矿候选观察。",
            }
        ),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "verified"
    assert decision.lifecycle_stage == "prelaunch"
    assert decision.tracking_decision == "watch"


def test_complete_mainnet_profile_without_actionable_opportunity_is_accepted_as_profile_only() -> None:
    candidate = _candidate(
        [
            _x_evidence(),
            _non_x_evidence(supports_fact="project_exists"),
            _non_x_evidence(
                source_url="https://docs.example.invalid/mainnet",
                supports_fact="mainnet_status",
                quote_text="Mainnet is live.",
                claim="官方文档确认主网已上线。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/network",
                supports_fact="network_params",
                quote_text="Chain ID is 4326 on an Ethereum L2 network.",
                claim="官方文档确认网络参数。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/risk",
                supports_fact="risk_assessment",
                quote_text="RPC endpoints are rate limited and may change.",
                claim="官方文档提示 RPC 有限流和变更风险。",
            ),
        ],
        verification_audit=_audit(
            decision_json={
                "decision": "verified",
                "lifecycle_stage": "mainnet",
                "primary_chain": "Ethereum L2",
                "risk_level": "medium",
                "current_score": 72,
                "score_status": "scored",
                "tracking_decision": "watch",
                "risk_flags": ["rpc_rate_limited"],
                "reason": "official profile evidence complete",
            }
        ),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "verified"
    assert decision.should_continue is True
    assert decision.rejection_rule_id is None
    assert decision.lifecycle_stage == "mainnet"
    assert decision.tracking_decision == "watch"


def test_complete_mainnet_profile_with_mining_reward_is_accepted() -> None:
    candidate = _candidate(
        [
            _x_evidence(),
            _non_x_evidence(supports_fact="project_exists"),
            _non_x_evidence(
                source_url="https://docs.example.invalid/mainnet",
                supports_fact="mainnet_status",
                quote_text="Mainnet is live.",
                claim="官方文档确认主网已上线。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/network",
                supports_fact="network_params",
                quote_text="Chain ID is 4326 on an Ethereum L2 network.",
                claim="官方文档确认网络参数。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/risk",
                supports_fact="risk_assessment",
                quote_text="RPC endpoints are rate limited and may change.",
                claim="官方文档提示 RPC 有限流和变更风险。",
            ),
            _non_x_evidence(
                source_url="https://docs.example.invalid/mining",
                supports_fact="mining_reward",
                quote_text="Users can mine protocol rewards on mainnet.",
                claim="官方文档确认主网挖矿奖励。",
            ),
        ],
        verification_audit=_audit(
            decision_json={
                "decision": "verified",
                "lifecycle_stage": "mainnet",
                "primary_chain": "Ethereum L2",
                "risk_level": "medium",
                "current_score": 74,
                "score_status": "scored",
                "tracking_decision": "track",
                "risk_flags": ["smart_contract_risk"],
                "reason": "official mining reward evidence complete",
            }
        ),
    )

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "verified"
    assert decision.should_continue is True
    assert decision.lifecycle_stage == "mainnet"
    assert decision.tracking_decision == "track"


def test_old_testnet_evidence_is_not_rejected_by_age_gate() -> None:
    old_time = datetime.now(UTC) - timedelta(days=8)
    candidate = _candidate([
        _x_evidence(),
        _non_x_evidence(supports_fact="testnet_status", captured_at=old_time),
    ])

    decision = _source_verified_verifier().verify(candidate)

    assert decision.should_continue is False
    assert decision.rejection_rule_id != "stale_evidence"
    assert decision.rejection_rule_id == "missing_project_identity_evidence"


def test_old_airdrop_evidence_is_not_rejected_by_24_hour_gate() -> None:
    old_time = datetime.now(UTC) - timedelta(hours=25)
    candidate = _candidate([
        _x_evidence(),
        _non_x_evidence(supports_fact="airdrop_claim", captured_at=old_time),
    ])

    decision = _source_verified_verifier().verify(candidate)

    assert decision.should_continue is False
    assert decision.rejection_rule_id != "expired_evidence"
    assert decision.rejection_rule_id == "missing_project_identity_evidence"


def test_mainnet_evidence_archives_old_testnet_opportunity() -> None:
    candidate = _candidate([
        _x_evidence(quote_text="Testnet tasks are still active."),
        _non_x_evidence(supports_fact="testnet_status", claim="测试网任务仍可参与。"),
        _non_x_evidence(
            source_url="https://docs.example.invalid/mainnet",
            supports_fact="mainnet_status",
            quote_text="Mainnet is live.",
            claim="官方文档确认主网已上线。",
        ),
    ])

    decision = _source_verified_verifier().verify(candidate)

    assert decision.freshness_status == "expired"
    assert decision.tracking_decision == "archive"
    assert decision.rejection_rule_id == "mainnet_supersedes_testnet"


def test_airdrop_negative_rumor_does_not_stop_tracking_without_hard_evidence() -> None:
    candidate = _candidate([
        _x_evidence(),
        _non_x_evidence(
            source_type="community",
            supports_fact="airdrop_negative_rumor",
            quote_text="Community members say the airdrop may be negative ROI.",
            claim="社区传闻空投可能负收益。",
        ),
    ])

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "conflicting"
    assert decision.tracking_decision == "watch"
    assert decision.rejection_rule_id == "community_rumor_only"


def test_airdrop_negative_roi_can_stop_tracking_with_settlement_evidence() -> None:
    candidate = _candidate([
        _x_evidence(),
        _non_x_evidence(
            source_type="official_settlement",
            supports_fact="airdrop_negative_roi",
            quote_text="Official settlement data confirms rewards were lower than required costs.",
            claim="官方结算数据确认收益低于成本。",
        ),
    ])

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "rejected"
    assert decision.tracking_decision == "stop_tracking"
    assert decision.rejection_rule_id == "airdrop_negative_roi_verified"


def test_conflicting_evidence_is_not_publicly_recommended() -> None:
    candidate = _candidate([
        _x_evidence(),
        _non_x_evidence(supports_fact="testnet_status", claim="官方文档称项目仍处于测试网。"),
        _non_x_evidence(
            source_url="https://docs.example.invalid/mainnet",
            supports_fact="conflicting",
            quote_text="Mainnet status is disputed by another official page.",
            claim="另一官方页面与测试网状态冲突。",
        ),
    ])

    decision = _source_verified_verifier().verify(candidate)

    assert decision.verification_status == "conflicting"
    assert decision.should_continue is False
    assert decision.rejection_rule_id == "conflicting_evidence"


def _expected_input_hash(value: dict) -> str:
    payload = {
        "name": value["name"],
        "source": value["source"],
        "run_id": value["run_id"],
        "idempotency_key": value["idempotency_key"],
        "verification_method": value["verification_method"],
        "evidence": [
            item.model_dump(mode="json", exclude_none=True) if isinstance(item, DiscoveryEvidence) else item
            for item in value["evidence"]
        ],
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def _start_http_server(routes: dict[str, tuple[int, dict[str, str], str]]) -> ThreadingHTTPServer:
    request_counts: dict[str, int] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            key = f"GET {self.path}"
            request_counts[key] = request_counts.get(key, 0) + 1
            status, headers, body = routes.get(key, (404, {}, "not found"))
            self.send_response(status)
            for key, value in headers.items():
                self.send_header(key, value)
            self.end_headers()
            self.wfile.write(body.encode("utf-8"))

        def log_message(self, format: str, *args) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.request_counts = request_counts  # type: ignore[attr-defined]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server
