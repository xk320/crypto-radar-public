from datetime import UTC, datetime

from app.services.tracking_policy import evaluate_tracking_decision


def test_mainnet_launch_archives_stale_testnet_opportunity() -> None:
    decision = evaluate_tracking_decision(
        project_name="Monad",
        current_lifecycle_stage="mainnet",
        mainnet_launched_at=datetime(2025, 11, 24, tzinfo=UTC),
        opportunity_type="testnet",
        airdrop_status="unknown",
        realized_status="unrealized",
        return_amount=None,
        evidence_text="Public mainnet launched on 2025-11-24. Older testnet tasks are no longer current.",
    )

    assert decision.lifecycle_stage == "mainnet"
    assert decision.tracking_decision == "archive"
    assert decision.opportunity_status == "expired"
    assert decision.recommended_action == "归档测试网任务，只保留复盘；后续只跟踪主网生态、治理或真实收益机会。"
    assert decision.should_track is False


def test_settled_anti_sybil_or_negative_airdrop_stops_tracking() -> None:
    decision = evaluate_tracking_decision(
        project_name="ExampleDrop",
        current_lifecycle_stage="mainnet",
        mainnet_launched_at=datetime(2026, 1, 10, tzinfo=UTC),
        opportunity_type="airdrop",
        airdrop_status="anti_sybil_penalty",
        realized_status="failed",
        return_amount=-18.5,
        evidence_text="Airdrop settled; wallet cluster was filtered as Sybil and gas cost exceeded reward.",
    )

    assert decision.tracking_decision == "stop_tracking"
    assert decision.opportunity_status == "rejected"
    assert decision.stop_reason == "airdrop_anti_sybil_or_negative_roi"
    assert decision.should_track is False


def test_unsettled_negative_airdrop_rumor_stays_watch() -> None:
    decision = evaluate_tracking_decision(
        project_name="ExampleDrop",
        current_lifecycle_stage="mainnet",
        mainnet_launched_at=datetime(2026, 1, 10, tzinfo=UTC),
        opportunity_type="airdrop",
        airdrop_status="anti_sybil_penalty",
        realized_status="unrealized",
        return_amount=-18.5,
        evidence_text="Community rumor says some wallets may be sybil filtered and ROI could be negative.",
    )

    assert decision.tracking_decision == "watch"
    assert decision.opportunity_status == "watching"
    assert decision.stop_reason is None
    assert decision.should_track is True
