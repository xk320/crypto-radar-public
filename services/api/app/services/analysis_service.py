import hashlib
import json
from typing import Any

from pydantic_core import to_jsonable_python

from app.schemas.analysis import AnalysisOpportunity, AnalysisResult, AnalysisRisk, Citation
from app.services.tracking_policy import evaluate_tracking_decision


def stable_hash(value: Any) -> str:
    payload = json.dumps(to_jsonable_python(value), ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


class DeterministicAnalyzer:
    def analyze(self, evidence: list[dict[str, Any]]) -> AnalysisResult:
        citations = [_citation_from_evidence(item, index) for index, item in enumerate(evidence)]
        text = " ".join(citation.quote_text for citation in citations).lower()
        citation_ids = [citation.evidence_id for citation in citations]

        opportunities: list[AnalysisOpportunity] = []
        has_testnet_signal = "testnet" in text or "测试网" in text
        has_mainnet_signal = _has_mainnet_signal(text)
        if has_testnet_signal and has_mainnet_signal:
            decision = evaluate_tracking_decision(
                project_name="unknown",
                current_lifecycle_stage="mainnet",
                mainnet_launched_at=None,
                opportunity_type="testnet",
                airdrop_status="unknown",
                realized_status="unrealized",
                return_amount=None,
                evidence_text=text,
            )
            opportunities.append(
                AnalysisOpportunity(
                    opportunity_type="mainnet_ecosystem",
                    title="Mainnet ecosystem follow-up",
                    recommended_action=decision.recommended_action,
                    citations=citation_ids,
                    status="watching",
                    tracking_decision="watch",
                    lifecycle_stage=decision.lifecycle_stage,
                    stop_reason=decision.stop_reason,
                )
            )
        elif has_testnet_signal:
            opportunities.append(
                AnalysisOpportunity(
                    opportunity_type="testnet",
                    title="Testnet activity opportunity",
                    recommended_action="Verify official testnet tasks and record proof links.",
                    citations=citation_ids,
                    lifecycle_stage="testnet",
                )
            )
        elif has_mainnet_signal:
            opportunities.append(
                AnalysisOpportunity(
                    opportunity_type="mainnet_ecosystem",
                    title="Mainnet ecosystem follow-up",
                    recommended_action="继续观察主网生态、治理或真实收益机会，避免把旧测试网任务当成当前机会。",
                    citations=citation_ids,
                    status="watching",
                    tracking_decision="watch",
                    lifecycle_stage="mainnet",
                )
            )
        if "airdrop" in text or "空投" in text:
            has_airdrop_settlement = _has_airdrop_settlement_signal(text)
            airdrop_decision = evaluate_tracking_decision(
                project_name="unknown",
                current_lifecycle_stage="mainnet" if has_mainnet_signal else None,
                mainnet_launched_at=None,
                opportunity_type="airdrop",
                airdrop_status=_airdrop_status_from_text(text),
                realized_status="failed" if has_airdrop_settlement and _has_failed_airdrop_signal(text) else "unrealized",
                return_amount=-1.0 if has_airdrop_settlement and _has_negative_roi_signal(text) else None,
                evidence_text=text,
            )
            opportunities.append(
                AnalysisOpportunity(
                    opportunity_type="airdrop",
                    title="Airdrop settlement review"
                    if airdrop_decision.tracking_decision == "stop_tracking"
                    else "Potential airdrop opportunity",
                    recommended_action=airdrop_decision.recommended_action
                    if airdrop_decision.tracking_decision == "stop_tracking"
                    else "Track eligibility criteria and avoid spam actions.",
                    citations=citation_ids,
                    status=airdrop_decision.opportunity_status,
                    tracking_decision=airdrop_decision.tracking_decision,
                    lifecycle_stage=airdrop_decision.lifecycle_stage,
                    stop_reason=airdrop_decision.stop_reason,
                )
            )

        risks: list[AnalysisRisk] = []
        if "kyc" in text:
            risks.append(
                AnalysisRisk(
                    risk_type="kyc",
                    severity="medium",
                    description="Evidence mentions KYC, so eligibility and privacy risk need review.",
                    citations=citation_ids,
                )
            )

        summary = _build_summary(opportunities=opportunities, risks=risks, evidence_count=len(citations))
        confidence = _confidence_for(opportunities=opportunities, risks=risks, evidence_count=len(citations))
        input_hash = stable_hash(evidence)
        output_payload = {
            "summary": summary,
            "opportunities": [item.model_dump() for item in opportunities],
            "risks": [item.model_dump() for item in risks],
            "citations": [item.model_dump() for item in citations],
            "confidence": confidence,
        }

        return AnalysisResult(
            summary=summary,
            opportunities=opportunities,
            risks=risks,
            citations=citations,
            confidence=confidence,
            input_hash=input_hash,
            output_hash=stable_hash(output_payload),
        )


def _citation_from_evidence(item: dict[str, Any], index: int) -> Citation:
    evidence_id = str(item.get("id") or f"evidence-{index + 1}")
    return Citation(
        evidence_id=evidence_id,
        source_url=item.get("source_url"),
        quote_text=str(item.get("quote_text") or item.get("claim") or ""),
    )


def _build_summary(
    *, opportunities: list[AnalysisOpportunity], risks: list[AnalysisRisk], evidence_count: int
) -> str:
    opportunity_text = ", ".join(item.opportunity_type for item in opportunities) or "no clear opportunity"
    risk_text = ", ".join(item.risk_type for item in risks) or "no explicit risk"
    return f"Analyzed {evidence_count} evidence items; detected {opportunity_text}; risks: {risk_text}."


def _confidence_for(
    *, opportunities: list[AnalysisOpportunity], risks: list[AnalysisRisk], evidence_count: int
) -> float:
    base = 0.5 + min(evidence_count, 5) * 0.04 + len(opportunities) * 0.08
    penalty = len(risks) * 0.06
    return max(0.1, min(0.92, round(base - penalty, 2)))


def _has_mainnet_signal(text: str) -> bool:
    return "mainnet" in text or "主网" in text


def _airdrop_status_from_text(text: str) -> str:
    if "anti sybil" in text or "anti-sybil" in text or "sybil filtered" in text or "女巫" in text or "反撸" in text:
        return "anti_sybil_penalty"
    if "settled no reward" in text or "无奖励" in text:
        return "settled_no_reward"
    return "unknown"


def _has_failed_airdrop_signal(text: str) -> bool:
    return (
        "sybil filtered" in text
        or "no reward" in text
        or "negative" in text
        or "反撸" in text
        or "女巫过滤" in text
        or "负收益" in text
    )


def _has_negative_roi_signal(text: str) -> bool:
    return "negative" in text or "负收益" in text or "反撸" in text


def _has_airdrop_settlement_signal(text: str) -> bool:
    return (
        "settled" in text
        or "settlement" in text
        or "claim opened" in text
        or "claim closed" in text
        or "allocation" in text
        or "已结算" in text
        or "空投发放" in text
        or "申领结束" in text
    )
