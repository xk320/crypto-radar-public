from datetime import datetime

from pydantic import BaseModel


class TrackingDecision(BaseModel):
    project_name: str
    lifecycle_stage: str
    tracking_decision: str
    opportunity_status: str
    recommended_action: str
    should_track: bool
    stop_reason: str | None = None


def evaluate_tracking_decision(
    *,
    project_name: str,
    current_lifecycle_stage: str | None,
    mainnet_launched_at: datetime | None,
    opportunity_type: str,
    airdrop_status: str | None,
    realized_status: str | None,
    return_amount: float | None,
    evidence_text: str,
) -> TrackingDecision:
    lifecycle_stage = _normalize_lifecycle_stage(current_lifecycle_stage, mainnet_launched_at, evidence_text)
    normalized_opportunity_type = opportunity_type.strip().lower()
    normalized_airdrop_status = (airdrop_status or "unknown").strip().lower()
    normalized_realized_status = (realized_status or "unrealized").strip().lower()
    airdrop_is_settled = _has_settlement_signal(evidence_text) or normalized_realized_status in {"realized", "failed"}

    if lifecycle_stage == "mainnet" and normalized_opportunity_type == "testnet":
        return TrackingDecision(
            project_name=project_name,
            lifecycle_stage=lifecycle_stage,
            tracking_decision="archive",
            opportunity_status="expired",
            recommended_action="归档测试网任务，只保留复盘；后续只跟踪主网生态、治理或真实收益机会。",
            should_track=False,
            stop_reason="mainnet_launched_testnet_expired",
        )

    if normalized_opportunity_type == "airdrop" and airdrop_is_settled and (
        normalized_airdrop_status in {"anti_sybil_penalty", "sybil_filtered", "settled_no_reward"}
        or normalized_realized_status == "failed"
        or (return_amount is not None and return_amount < 0)
    ):
        return TrackingDecision(
            project_name=project_name,
            lifecycle_stage=lifecycle_stage,
            tracking_decision="stop_tracking",
            opportunity_status="rejected",
            recommended_action="停止继续投入，归档为反撸/负收益案例，只保留复盘经验和风险标签。",
            should_track=False,
            stop_reason="airdrop_anti_sybil_or_negative_roi",
        )

    return TrackingDecision(
        project_name=project_name,
        lifecycle_stage=lifecycle_stage,
        tracking_decision="watch" if normalized_opportunity_type == "airdrop" else "track",
        opportunity_status="watching" if normalized_opportunity_type == "airdrop" else "discovered",
        recommended_action="继续跟踪公开证据，控制成本并等待更高置信度信号。",
        should_track=True,
    )


def _normalize_lifecycle_stage(stage: str | None, mainnet_launched_at: datetime | None, evidence_text: str) -> str:
    normalized = (stage or "").strip().lower()
    if normalized in {"mainnet", "主网"} or mainnet_launched_at is not None:
        return "mainnet"
    if normalized in {"testnet", "测试网"}:
        return "testnet"
    if "mainnet" in evidence_text.lower() or "主网" in evidence_text:
        return "mainnet"
    return normalized or "unknown"


def _has_settlement_signal(evidence_text: str) -> bool:
    text = evidence_text.lower()
    return (
        "settled" in text
        or "settlement" in text
        or "claim opened" in text
        or "claim closed" in text
        or "allocation" in text
        or "已结算" in evidence_text
        or "空投发放" in evidence_text
        or "申领结束" in evidence_text
    )
