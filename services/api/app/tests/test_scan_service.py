from app.schemas.analysis import AnalysisOpportunity
from app.services.scan_service import InMemoryScanRepository, ScanRequest, ScanService, build_idempotency_key


def test_idempotency_key_is_stable_for_same_input() -> None:
    first = build_idempotency_key(query_text="Monad", entry_url="https://x.com/monad_xyz", scan_type="manual")
    second = build_idempotency_key(query_text="Monad", entry_url="https://x.com/monad_xyz", scan_type="manual")

    assert first == second
    assert len(first) == 64
    assert build_idempotency_key(query_text="ab", entry_url="c", scan_type="manual") != build_idempotency_key(
        query_text="a", entry_url="bc", scan_type="manual"
    )


def test_manual_scan_is_idempotent_and_writes_pipeline_records() -> None:
    repository = InMemoryScanRepository()
    service = ScanService(repository=repository)
    request = ScanRequest(
        query_text="Monad",
        entry_url="https://x.com/monad_xyz",
        sources=["website", "github"],
    )

    first = service.run_manual_scan(request)
    second = service.run_manual_scan(request)

    assert first.scan_run_id == second.scan_run_id
    assert len(repository.scan_runs) == 1
    assert repository.scan_runs[0].status == "completed"
    assert repository.scan_runs[0].idempotency_key == build_idempotency_key(
        query_text="Monad", entry_url="https://x.com/monad_xyz", scan_type="manual"
    )
    assert len(repository.scan_observations) >= 1
    assert len(repository.evidence_items) >= 1
    assert len(repository.analyses) == 1
    assert len(repository.scores) == 1
    assert repository.score_components
    assert repository.opportunities
    assert repository.projects[0].is_seed is False


def test_scan_request_rejects_blank_query_text() -> None:
    try:
        ScanRequest(query_text="   ")
    except ValueError:
        return
    raise AssertionError("blank query_text should be rejected")


def test_scan_opportunity_cards_preserve_analysis_tracking_status() -> None:
    service = ScanService(repository=InMemoryScanRepository())
    request = ScanRequest(query_text="ExampleDrop")

    cards = service._build_opportunities(
        request=request,
        analysis_opportunities=[
            AnalysisOpportunity(
                opportunity_type="airdrop",
                title="Airdrop settlement review",
                recommended_action="停止继续投入，归档为反撸/负收益案例，只保留复盘经验和风险标签。",
                status="rejected",
                tracking_decision="stop_tracking",
                lifecycle_stage="mainnet",
                stop_reason="airdrop_anti_sybil_or_negative_roi",
            )
        ],
        score=33.0,
    )

    assert cards[0].status == "rejected"
    assert cards[0].tracking_decision == "stop_tracking"
    assert cards[0].lifecycle_stage == "mainnet"
    assert cards[0].stop_reason == "airdrop_anti_sybil_or_negative_roi"
    assert cards[0].recommended_action.startswith("停止继续投入")
