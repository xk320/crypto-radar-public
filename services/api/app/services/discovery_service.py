import hashlib
import html
import ipaddress
import json
import re
import socket
from datetime import UTC, datetime
from decimal import Decimal
from urllib.parse import urlparse
from typing import Literal, Protocol

import httpx
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Analysis as AnalysisModel
from app.models import EvidenceItem as EvidenceItemModel
from app.models import Opportunity as OpportunityModel
from app.models import Project as ProjectModel
from app.models import ProjectCandidate as ProjectCandidateModel
from app.models import ScanRun as ScanRunModel
from app.schemas.opportunity import OpportunityCard
from app.schemas.project import EvidenceItem as SchemaEvidenceItem
from app.schemas.project import ProjectCandidateSummary
from app.schemas.project import ProjectSummary
from app.services.scan_service import _slugify


VERIFIED_SOURCE_TYPES = {
    "official_docs",
    "official_website",
    "official_blog",
    "official_github",
    "github_repository",
    "defillama",
    "rootdata",
    "coingecko",
    "coinmarketcap",
    "l2beat",
    "block_explorer",
    "chain_registry",
}
ACTIONABLE_OPPORTUNITY_FACTS = {
    "airdrop_claim",
    "airdrop_program",
    "testnet_task",
    "incentive_program",
    "points_program",
    "mining_reward",
    "mining_program",
    "campaign_window",
}
SPECIAL_FACT_SOURCE_TYPES = {
    "community": {"airdrop_negative_rumor"},
    "official_settlement": {"airdrop_negative_roi", "airdrop_settlement"},
}


class DiscoveryEvidence(BaseModel):
    source_url: str | None = None
    quote_text: str
    captured_at: datetime | None = None
    source_type: str | None = None
    supports_fact: str | None = None
    access_status: str | None = None
    claim: str | None = None


class CandidateProject(BaseModel):
    name: str
    source: str
    run_id: str | None = None
    idempotency_key: str | None = None
    verification_method: str | None = None
    verification_audit: dict | None = None
    evidence: list[DiscoveryEvidence] = Field(default_factory=list)


class RawDiscoveryCandidate(BaseModel):
    name: str
    source: str
    run_id: str | None = None
    idempotency_key: str | None = None
    evidence: list[DiscoveryEvidence] = Field(default_factory=list)
    metadata: dict | None = None


class RawCandidateRecord(BaseModel):
    name: str
    candidate_id: int
    decision_status: str
    candidate_fingerprint: str


class RawDiscoveryIngestResult(BaseModel):
    discovered_count: int
    persisted_count: int
    candidates: list[RawCandidateRecord]


class PendingRawCandidateItem(BaseModel):
    candidate_id: int
    raw_name: str
    candidate_url: str | None = None
    platform: str | None = None
    decision_status: str
    run_id: str | None = None
    updated_at: datetime
    raw_candidate: RawDiscoveryCandidate


class PendingRawCandidateListResult(BaseModel):
    total: int
    candidates: list[PendingRawCandidateItem]


class CandidateReviewResult(BaseModel):
    candidate_id: int
    run_id: str
    status: Literal["unverified", "rejected", "conflicting"]
    reason: str
    evidence_urls: list[str] = Field(default_factory=list, max_length=50)
    reviewed_by: str
    reviewed_at: datetime
    decision_json: dict = Field(default_factory=dict)


class CandidateReviewWriteItem(BaseModel):
    candidate_id: int
    status: str
    write_status: Literal["updated", "skipped"]
    reason: str
    analysis_id: int | None = None


class CandidateReviewWriteResult(BaseModel):
    received_count: int
    updated_count: int
    skipped_count: int
    results: list[CandidateReviewWriteItem]


class VerificationDecision(BaseModel):
    project_name: str
    verification_status: str
    should_continue: bool
    lifecycle_stage: str
    reason: str
    primary_chain: str | None = None
    risk_level: str | None = None
    current_score: float | None = None
    score_status: str | None = None
    verified_source_url: str | None = None
    verified_at: datetime | None = None
    freshness_status: str = "unknown"
    tracking_decision: str | None = None
    rejection_rule_id: str | None = None
    payload_hash: str | None = None
    project_id: int | None = None
    candidate_id: int | None = None
    analysis_id: int | None = None
    run_id: str | None = None


class DiscoveryRunResult(BaseModel):
    discovered_count: int
    accepted_count: int
    rejected_count: int
    decisions: list[VerificationDecision]


class ScriptDiscoveryProvider(Protocol):
    def discover(self) -> list[CandidateProject]:
        ...


class AiProjectVerifier(Protocol):
    def verify(self, candidate: CandidateProject) -> VerificationDecision:
        ...


class EvidenceSourceCheck(BaseModel):
    status: str
    reason: str
    content_hash: str | None = None


class EvidenceSourceVerifier(Protocol):
    def verify(self, evidence: DiscoveryEvidence) -> EvidenceSourceCheck:
        ...


class EmptyScriptDiscoveryProvider:
    def discover(self) -> list[CandidateProject]:
        return []


class EvidenceBasedAiVerifier:
    def __init__(
        self,
        *,
        server_ai_provider: str = "disabled",
        evidence_source_verifier: EvidenceSourceVerifier | None = None,
    ) -> None:
        self.server_ai_provider = server_ai_provider
        self.evidence_source_verifier = evidence_source_verifier or UrlContentEvidenceSourceVerifier()

    def verify(self, candidate: CandidateProject) -> VerificationDecision:
        audit_decision = _audit_rejection(candidate)
        if audit_decision is not None:
            return audit_decision
        campaign_title_decision = _campaign_title_decision(candidate)
        if campaign_title_decision is not None:
            return campaign_title_decision
        if candidate.verification_method == "rules_cross_source_review" and self.server_ai_provider == "disabled":
            return _reject(candidate, "server_ai_disabled", "模型核验未启用，规则门禁不能发布为已核验项目。")

        complete_non_x = [
            item
            for item in candidate.evidence
            if item.source_url and not _is_x_url(item.source_url) and _evidence_has_required_fields(item)
        ]
        if any(item.source_url and not _is_x_url(item.source_url) and not _evidence_has_required_fields(item) for item in candidate.evidence):
            return _reject(candidate, "incomplete_evidence", "非 X 证据缺少 URL、摘录、claim、采集时间或访问状态。")

        accessible_non_x = [item for item in complete_non_x if item.access_status == "accessible"]
        if any(item.source_url and not _is_x_url(item.source_url) for item in candidate.evidence) and not accessible_non_x:
            return _reject(candidate, "no_accessible_non_x_evidence", "没有可访问的非 X 证据。")

        x_only_evidence = next((item for item in candidate.evidence if item.source_url), None)
        if not accessible_non_x:
            if candidate.source == "x_local_collector" or (x_only_evidence and _is_x_url(x_only_evidence.source_url)):
                return _reject(
                    candidate,
                    "x_only",
                    "X/Twitter 仅作为本地采集线索，必须由官网、文档、可信数据站或其他公开来源交叉核验后才能入库。",
                    verified_source_url=x_only_evidence.source_url if x_only_evidence else None,
                )
            return _reject(candidate, "no_verifiable_source", "没有可验证来源，不能进入公开项目库。")

        verified_non_x, source_check = _verified_source_evidence(accessible_non_x, self.evidence_source_verifier)
        if not verified_non_x:
            return _reject(
                candidate,
                "source_verification_failed",
                f"服务器未能回读并核验证据来源：{source_check.reason if source_check else '没有通过服务器复核的非 X 来源。'}",
            )
        verified_evidence = verified_non_x[0]

        source_type_decision = _source_type_decision(candidate, verified_non_x)
        if source_type_decision is not None:
            return source_type_decision
        lifecycle_decision = _lifecycle_evidence_decision(candidate, verified_non_x)
        if lifecycle_decision is not None:
            return lifecycle_decision

        special_decision = _special_fact_decision(candidate, verified_non_x)
        if special_decision is not None:
            return special_decision
        profile_decision = _profile_gate_decision(candidate, verified_non_x)
        if profile_decision is not None:
            return profile_decision

        text = verified_evidence.quote_text.lower()
        supports_facts = {item.supports_fact for item in verified_non_x}
        decision_json = (candidate.verification_audit or {}).get("decision_json") or {}
        project_name = _decision_project_name(candidate)
        reviewed_lifecycle_stage = str(decision_json.get("lifecycle_stage") or "").strip().lower()
        if reviewed_lifecycle_stage in {"mainnet", "testnet", "prelaunch", "unknown", "archived"}:
            lifecycle_stage = reviewed_lifecycle_stage
        elif "mainnet_status" in supports_facts or "mainnet" in text or "主网" in verified_evidence.quote_text:
            lifecycle_stage = "mainnet"
        elif "testnet_status" in supports_facts or "testnet" in text or "测试网" in verified_evidence.quote_text:
            lifecycle_stage = "testnet"
        else:
            lifecycle_stage = "unknown"
        return VerificationDecision(
            project_name=project_name,
            verification_status="verified",
            should_continue=True,
            lifecycle_stage=lifecycle_stage,
            reason="规则门禁已基于可追溯来源完成核验。",
            primary_chain=decision_json.get("primary_chain"),
            risk_level=decision_json.get("risk_level"),
            current_score=decision_json.get("current_score"),
            score_status=decision_json.get("score_status"),
            verified_source_url=_primary_profile_source_url(verified_non_x) or verified_evidence.source_url,
            verified_at=datetime.now(UTC),
            freshness_status="fresh",
            tracking_decision=decision_json.get("tracking_decision") or "track",
            run_id=candidate.run_id,
        )


class UrlContentEvidenceSourceVerifier:
    def __init__(self, *, timeout_seconds: float = 20.0, max_bytes: int = 512_000) -> None:
        self.timeout_seconds = timeout_seconds
        self.max_bytes = max_bytes
        self._content_cache: dict[str, tuple[str, str]] = {}

    def verify(self, evidence: DiscoveryEvidence) -> EvidenceSourceCheck:
        if not evidence.source_url:
            return EvidenceSourceCheck(status="rejected", reason="证据缺少 source_url。")
        parsed = urlparse(evidence.source_url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            return EvidenceSourceCheck(status="rejected", reason="只允许 http/https 公开来源。")
        if _is_blocked_source_host(parsed.hostname):
            return EvidenceSourceCheck(status="rejected", reason="来源域名不是可公开复核的公网地址。")

        cache_key = evidence.source_url
        cached = self._content_cache.get(cache_key)
        if cached is None:
            try:
                with httpx.Client(
                    follow_redirects=False,
                    timeout=self.timeout_seconds,
                    trust_env=False,
                    headers={"User-Agent": "CryptoRadarVerifier/1.0 (+source verification)"},
                ) as client:
                    response = client.get(evidence.source_url)
                if 300 <= response.status_code < 400:
                    return EvidenceSourceCheck(status="rejected", reason=f"来源发生重定向，已拒绝：{_safe_source_label(evidence.source_url)}。")
                if response.status_code >= 400:
                    return EvidenceSourceCheck(status="rejected", reason=f"来源返回 HTTP {response.status_code}：{_safe_source_label(evidence.source_url)}。")
                body = response.content[: self.max_bytes + 1]
            except httpx.HTTPError as exc:
                detail = str(exc).splitlines()[0][:160]
                suffix = f"：{detail}" if detail else ""
                return EvidenceSourceCheck(
                    status="rejected",
                    reason=f"来源无法访问：{exc.__class__.__name__}{suffix}；{_safe_source_label(evidence.source_url)}。",
                )
            except Exception as exc:
                detail = str(exc).splitlines()[0][:160]
                suffix = f"：{detail}" if detail else ""
                return EvidenceSourceCheck(status="rejected", reason=f"来源无法访问：{exc.__class__.__name__}{suffix}；{_safe_source_label(evidence.source_url)}。")

            text = body.decode("utf-8", errors="ignore")
            cached = (text, _hash_text(text))
            self._content_cache[cache_key] = cached
        text, content_hash = cached
        quote = _compact_readable_text(evidence.quote_text)
        compact_text = _compact_readable_text(text)
        raw_text = html.unescape(text)
        if quote and quote not in compact_text and evidence.quote_text not in raw_text:
            return EvidenceSourceCheck(status="rejected", reason=f"服务器回读内容中未找到证据摘录：{_safe_source_label(evidence.source_url)}。")
        return EvidenceSourceCheck(
            status="verified",
            reason="服务器已回读来源并匹配证据摘录。",
            content_hash=content_hash,
        )


def _safe_source_label(value: str | None) -> str:
    parsed = urlparse(value or "")
    if not parsed.hostname:
        return "<invalid-source-url>"
    return f"{parsed.hostname}{parsed.path}"


def _verified_project_slug_candidates_for_pending(raw_name: str | None, normalized_name: str | None) -> list[str]:
    candidates: list[str] = []
    primary = (normalized_name or _slugify(raw_name or "")).strip()
    if primary:
        candidates.append(primary)
    raw = (raw_name or "").strip()
    if "." in raw:
        base = _slugify(raw.split(".", 1)[0])
        if base and base not in candidates:
            candidates.append(base)
    if "(" in raw and ")" in raw:
        prefix = _slugify(raw.split("(", 1)[0])
        if prefix and prefix not in candidates:
            candidates.append(prefix)
        for value in re.findall(r"\(([^)]+)\)", raw):
            alias = _slugify(value)
            if alias and alias not in candidates:
                candidates.append(alias)
    return candidates


def _pending_candidate_priority(row: object) -> int:
    """Lower score means the hourly AI reviewer should handle the candidate earlier."""
    metadata = getattr(row, "metadata_json", None)
    if not isinstance(metadata, dict):
        metadata = {}
    raw_candidate = metadata.get("raw_candidate") if isinstance(metadata.get("raw_candidate"), dict) else {}
    raw_metadata = raw_candidate.get("metadata") if isinstance(raw_candidate.get("metadata"), dict) else {}
    evidence = raw_candidate.get("evidence") if isinstance(raw_candidate.get("evidence"), list) else []
    platform = str(raw_candidate.get("source") or getattr(row, "platform", "") or "").lower()
    name = str(raw_candidate.get("name") or getattr(row, "raw_name", "") or "").lower()
    evidence_text = " ".join(
        " ".join(str(item.get(key, "")) for key in ("quote_text", "supports_fact", "claim", "source_type"))
        for item in evidence
        if isinstance(item, dict)
    ).lower()
    text = " ".join([platform, name, evidence_text, json.dumps(raw_metadata, ensure_ascii=False).lower()])

    score = 100
    if metadata.get("codex_review_priority") is True or metadata.get("manual_review_priority") is True:
        score -= 60
    actionable_terms = [
        "airdrop",
        "空投",
        "testnet",
        "测试网",
        "points",
        "积分",
        "reward",
        "rewards",
        "奖励",
        "incentive",
        "激励",
        "campaign",
        "quest",
        "task",
        "任务",
    ]
    mining_terms = [
        "pow",
        "proof of work",
        "mining",
        "mineable",
        "miner",
        "cpu",
        "gpu",
        "hashrate",
        "algorithm",
        "fair launch",
        "挖矿",
        "矿工",
    ]
    if any(term in text for term in actionable_terms):
        score -= 35
    if any(term in text for term in mining_terms):
        score -= 35
    if raw_metadata.get("mining_signal") is True:
        score -= 45
    if raw_metadata.get("topic_created_at"):
        score -= 15
    if any(item.get("supports_fact") in ACTIONABLE_OPPORTUNITY_FACTS for item in evidence if isinstance(item, dict)):
        score -= 45
    if "bitcointalk_altcoins" in platform and ("ann" in text or raw_metadata.get("mining_signal") is True):
        score -= 25
    if any(source in platform for source in ("airdrops_io", "airdropalert", "cryptorank_drophunting")):
        score -= 10
    if "mainnet_status" in text and not any(term in text for term in actionable_terms + mining_terms):
        score += 30
    if any(term in name for term in ("binance", "bybit", "mexc", "coinbase", "okx")):
        score += 25
    return max(0, score)


def _compact_readable_text(value: str) -> str:
    text = re.sub(r"<script\b[^>]*>.*?</script>", " ", value or "", flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"<style\b[^>]*>.*?</style>", " ", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    return re.sub(r"\s+([.,;:!?])", r"\1", " ".join(text.split()))


class DiscoveryRepository(Protocol):
    decisions: list[VerificationDecision]

    def record_scan_run(self, run_id: str, payload_hash: str) -> int:
        ...

    def record_decision(self, candidate: CandidateProject, decision: VerificationDecision) -> None:
        ...

    def persist_acceptance(self, candidate: CandidateProject, decision: VerificationDecision) -> None:
        ...

    def record_raw_candidates(self, candidates: list[RawDiscoveryCandidate]) -> RawDiscoveryIngestResult:
        ...

    def list_pending_raw_candidates(self, limit: int = 50) -> PendingRawCandidateListResult:
        ...

    def record_candidate_review_results(self, results: list[CandidateReviewResult]) -> CandidateReviewWriteResult:
        ...


class InMemoryDiscoveryRepository:
    def __init__(self) -> None:
        self.clear()

    def clear(self) -> None:
        self.accepted_projects: list[ProjectSummary] = []
        self.opportunities: list[OpportunityCard] = []
        self.project_evidence: dict[str, list[SchemaEvidenceItem]] = {}
        self.raw_candidates: list[ProjectCandidateSummary] = []
        self.raw_candidate_payloads: dict[int, RawDiscoveryCandidate] = {}
        self.raw_candidate_review_results: dict[int, list[dict]] = {}
        self.decisions: list[VerificationDecision] = []
        self._next_project_id = 1
        self._next_candidate_id = 1
        self._next_analysis_id = 1

    def record_scan_run(self, run_id: str, payload_hash: str) -> int:
        return 0

    def record_decision(self, candidate: CandidateProject, decision: VerificationDecision) -> None:
        if decision.candidate_id is None:
            decision.candidate_id = self._next_candidate_id
            self._next_candidate_id += 1
        if decision.analysis_id is None:
            decision.analysis_id = self._next_analysis_id
            self._next_analysis_id += 1
        self.decisions.append(decision)

    def persist_acceptance(self, candidate: CandidateProject, decision: VerificationDecision) -> None:
        slug = _slugify(decision.project_name)
        if decision.project_id is None:
            decision.project_id = self._next_project_id
            self._next_project_id += 1
        project = ProjectSummary(
            project_id=decision.project_id,
            candidate_id=decision.candidate_id,
            analysis_id=decision.analysis_id,
            slug=slug,
            canonical_name=decision.project_name,
            primary_chain=decision.primary_chain,
            category=decision.lifecycle_stage,
            current_score=decision.current_score,
            risk_level=decision.risk_level,
            confidence=0.8,
            evidence_count=len(candidate.evidence),
            last_analyzed_at=decision.verified_at,
            recommendation="watch",
            is_seed=False,
            verification_status=decision.verification_status,
            verified_at=decision.verified_at,
            verification_method="ai_source_review",
            source_url=decision.verified_source_url,
            freshness_status=decision.freshness_status,
            tracking_decision=decision.tracking_decision,
            verification_run_id=candidate.run_id,
        )
        self.accepted_projects = [item for item in self.accepted_projects if item.slug != slug]
        self.accepted_projects.append(project)
        self.opportunities = [item for item in self.opportunities if item.project_slug != slug]
        opportunity = _opportunity_card_from_decision(project=project, candidate=candidate, decision=decision)
        if opportunity is not None:
            self.opportunities.append(opportunity)
        self.project_evidence[slug] = [
            SchemaEvidenceItem(
                evidence_type="discovery",
                claim_type=decision.lifecycle_stage,
                quote_text=item.quote_text,
                source_url=item.source_url,
                captured_at=item.captured_at,
                credibility_score=0.8 if item.source_url else 0.2,
                is_seed=False,
            )
            for item in candidate.evidence
        ]

    def record_raw_candidates(self, candidates: list[RawDiscoveryCandidate]) -> RawDiscoveryIngestResult:
        records: list[RawCandidateRecord] = []
        for candidate in candidates:
            fingerprint = _raw_candidate_fingerprint(candidate)
            existing = next((item for item in self.raw_candidates if item.normalized_name == _slugify(candidate.name)), None)
            now = datetime.now(UTC)
            if existing is None:
                candidate_id = self._next_candidate_id
                self._next_candidate_id += 1
                self.raw_candidates.append(
                    ProjectCandidateSummary(
                        candidate_id=candidate_id,
                        raw_name=candidate.name,
                        normalized_name=_slugify(candidate.name),
                        candidate_url=next((item.source_url for item in candidate.evidence if item.source_url), None),
                        platform=candidate.source,
                        confidence=0.2,
                        decision_status="pending_ai_review",
                        reason="原始发现候选已入库，等待 AI/智能体核验。",
                        run_id=candidate.run_id,
                        discovered_at=now,
                        updated_at=now,
                    )
                )
                self.raw_candidate_payloads[candidate_id] = candidate
            else:
                candidate_id = existing.candidate_id
                existing.raw_name = candidate.name
                existing.candidate_url = existing.candidate_url or next((item.source_url for item in candidate.evidence if item.source_url), None)
                existing.platform = candidate.source
                existing.decision_status = "pending_ai_review" if existing.decision_status in {"new", "unverified"} else existing.decision_status
                existing.reason = "原始发现候选已入库，等待 AI/智能体核验。"
                existing.run_id = candidate.run_id or existing.run_id
                existing.updated_at = now
                self.raw_candidate_payloads[candidate_id] = candidate
            records.append(
                RawCandidateRecord(
                    name=candidate.name,
                    candidate_id=candidate_id,
                    decision_status="pending_ai_review",
                    candidate_fingerprint=fingerprint,
                )
            )
        return RawDiscoveryIngestResult(
            discovered_count=len(candidates),
            persisted_count=len(records),
            candidates=records,
        )

    def list_pending_raw_candidates(self, limit: int = 50) -> PendingRawCandidateListResult:
        pending = [
            item
            for item in self.raw_candidates
            if item.decision_status == "pending_ai_review"
        ]
        pending.sort(key=lambda item: (item.updated_at, item.candidate_id))
        selected = pending[:limit]
        exported_at = datetime.now(UTC)
        for item in selected:
            item.updated_at = exported_at
        return PendingRawCandidateListResult(
            total=len(pending),
            candidates=[
                PendingRawCandidateItem(
                    candidate_id=item.candidate_id,
                    raw_name=item.raw_name,
                    candidate_url=item.candidate_url,
                    platform=item.platform,
                    decision_status=item.decision_status,
                    run_id=item.run_id,
                    updated_at=item.updated_at,
                    raw_candidate=self.raw_candidate_payloads.get(item.candidate_id)
                    or RawDiscoveryCandidate(
                        name=item.raw_name,
                        source=item.platform or "unknown",
                        run_id=item.run_id,
                        evidence=[],
                    ),
                )
                for item in selected
            ],
        )

    def record_candidate_review_results(self, results: list[CandidateReviewResult]) -> CandidateReviewWriteResult:
        write_items: list[CandidateReviewWriteItem] = []
        updated_count = 0
        for result in results:
            candidate = next((item for item in self.raw_candidates if item.candidate_id == result.candidate_id), None)
            if candidate is None:
                write_items.append(
                    CandidateReviewWriteItem(
                        candidate_id=result.candidate_id,
                        status=result.status,
                        write_status="skipped",
                        reason="candidate_not_found",
                    )
                )
                continue
            candidate.decision_status = result.status
            candidate.reason = result.reason
            candidate.run_id = result.run_id or candidate.run_id
            candidate.updated_at = datetime.now(UTC)
            self.raw_candidate_review_results.setdefault(result.candidate_id, []).append(
                result.model_dump(mode="json")
            )
            analysis_id = self._next_analysis_id
            self._next_analysis_id += 1
            updated_count += 1
            write_items.append(
                CandidateReviewWriteItem(
                    candidate_id=result.candidate_id,
                    status=result.status,
                    write_status="updated",
                    reason=result.reason,
                    analysis_id=analysis_id,
                )
            )
        return CandidateReviewWriteResult(
            received_count=len(results),
            updated_count=updated_count,
            skipped_count=len(results) - updated_count,
            results=write_items,
        )


class SqlAlchemyDiscoveryRepository:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.decisions: list[VerificationDecision] = []
        self._scan_run_ids: dict[str, int] = {}
        self._candidate_ids: dict[str, int] = {}

    def record_scan_run(self, run_id: str, payload_hash: str) -> int:
        normalized_run_id = run_id or "unknown"
        idempotency_key = _hash_text(f"local-discovery:{normalized_run_id}:{payload_hash}")
        existing = self.session.scalar(select(ScanRunModel).where(ScanRunModel.idempotency_key == idempotency_key))
        if existing is None:
            new_scan_run = ScanRunModel(
                idempotency_key=idempotency_key,
                scan_type="local_verified_discovery",
                trigger_type="local_automation",
                query_text=normalized_run_id,
                status="completed",
                started_at=datetime.now(UTC),
                finished_at=datetime.now(UTC),
                stats_json={"payload_hash": payload_hash, "run_id": normalized_run_id},
            )
            existing = self._insert_or_get(
                new_scan_run,
                select(ScanRunModel).where(ScanRunModel.idempotency_key == idempotency_key),
            )
        self._scan_run_ids[normalized_run_id] = existing.id
        return existing.id

    def record_decision(self, candidate: CandidateProject, decision: VerificationDecision) -> None:
        self.decisions.append(decision)
        scan_run_id = self._scan_run_id_for(candidate, decision)
        candidate_row = self._upsert_candidate(candidate, decision, scan_run_id)
        decision.candidate_id = candidate_row.id
        if decision.verification_status != "verified" or not decision.should_continue:
            analysis = self._upsert_analysis(
                scan_run_id=scan_run_id,
                candidate_id=candidate_row.id,
                project_id=None,
                candidate=candidate,
                decision=decision,
                allow_promote_project_analysis=False,
            )
            if analysis is not None:
                decision.analysis_id = analysis.id

    def record_raw_candidates(self, candidates: list[RawDiscoveryCandidate]) -> RawDiscoveryIngestResult:
        records: list[RawCandidateRecord] = []
        for candidate in candidates:
            scan_run_id = self.record_scan_run(candidate.run_id or "unknown", _raw_candidate_hash(candidate))
            candidate_row = self._upsert_raw_candidate(candidate, scan_run_id)
            records.append(
                RawCandidateRecord(
                    name=candidate.name,
                    candidate_id=candidate_row.id,
                    decision_status=candidate_row.decision_status,
                    candidate_fingerprint=candidate_row.candidate_fingerprint,
                )
            )
        self.session.flush()
        return RawDiscoveryIngestResult(
            discovered_count=len(candidates),
            persisted_count=len(records),
            candidates=records,
        )

    def list_pending_raw_candidates(self, limit: int = 50) -> PendingRawCandidateListResult:
        self._mark_pending_candidates_resolved_by_existing_projects()
        effective_limit = max(1, min(int(limit), 200))
        candidate_window = max(1000, effective_limit * 20)
        filters = [
            ProjectCandidateModel.decision_status == "pending_ai_review",
            ProjectCandidateModel.project_id.is_(None),
        ]
        total = self.session.scalar(select(func.count()).select_from(ProjectCandidateModel).where(*filters)) or 0
        rows = list(
            self.session.scalars(
                select(ProjectCandidateModel)
                .where(*filters)
                .order_by(ProjectCandidateModel.updated_at.desc(), ProjectCandidateModel.id.desc())
                .limit(candidate_window)
            )
        )
        rows.sort(
            key=lambda row: (
                _pending_candidate_priority(row),
                row.updated_at or datetime.min,
                row.id,
            )
        )
        rows = rows[:effective_limit]
        exported_at = datetime.now(UTC)
        for row in rows:
            metadata = row.metadata_json if isinstance(row.metadata_json, dict) else {}
            row.metadata_json = {
                **metadata,
                "last_pending_exported_at": exported_at.isoformat(),
            }
            row.updated_at = exported_at
        return PendingRawCandidateListResult(
            total=total,
            candidates=[self._pending_raw_candidate_item(row) for row in rows],
        )

    def record_candidate_review_results(self, results: list[CandidateReviewResult]) -> CandidateReviewWriteResult:
        write_items: list[CandidateReviewWriteItem] = []
        updated_count = 0
        for result in results:
            candidate = self.session.scalar(
                select(ProjectCandidateModel)
                .where(ProjectCandidateModel.id == result.candidate_id)
                .with_for_update()
            )
            if candidate is None:
                write_items.append(
                    CandidateReviewWriteItem(
                        candidate_id=result.candidate_id,
                        status=result.status,
                        write_status="skipped",
                        reason="candidate_not_found",
                    )
                )
                continue
            if candidate.project_id is not None:
                write_items.append(
                    CandidateReviewWriteItem(
                        candidate_id=result.candidate_id,
                        status=result.status,
                        write_status="skipped",
                        reason="candidate_already_linked_to_project",
                    )
                )
                continue

            result_payload = result.model_dump(mode="json")
            payload_hash = _candidate_review_result_hash(result)
            scan_run_id = self.record_scan_run(result.run_id, payload_hash)
            candidate.decision_status = result.status
            candidate.reason = result.reason
            metadata = candidate.metadata_json if isinstance(candidate.metadata_json, dict) else {}
            review_results = metadata.get("review_results") if isinstance(metadata.get("review_results"), list) else []
            candidate.metadata_json = {
                **metadata,
                "run_id": result.run_id,
                "review_result": result_payload,
                "review_results": [*review_results, result_payload],
            }
            analysis = self._upsert_candidate_review_result_analysis(
                scan_run_id=scan_run_id,
                candidate_id=candidate.id,
                result=result,
                payload_hash=payload_hash,
            )
            updated_count += 1
            write_items.append(
                CandidateReviewWriteItem(
                    candidate_id=result.candidate_id,
                    status=result.status,
                    write_status="updated",
                    reason=result.reason,
                    analysis_id=analysis.id,
                )
            )
        if updated_count:
            self.session.flush()
        return CandidateReviewWriteResult(
            received_count=len(results),
            updated_count=updated_count,
            skipped_count=len(results) - updated_count,
            results=write_items,
        )

    def _mark_pending_candidates_resolved_by_existing_projects(self) -> None:
        rows = list(
            self.session.scalars(
                select(ProjectCandidateModel)
                .where(
                    ProjectCandidateModel.decision_status == "pending_ai_review",
                    ProjectCandidateModel.project_id.is_(None),
                    ProjectCandidateModel.normalized_name.is_not(None),
                )
                .order_by(ProjectCandidateModel.updated_at.asc(), ProjectCandidateModel.id.asc())
                .limit(500)
            )
        )
        for row in rows:
            project = self._verified_project_for_pending_candidate(row)
            if project is None:
                continue
            row.project_id = project.id
            row.decision_status = "verified"
            row.reason = "同名项目已通过核验并进入项目库，待核验候选已自动关联。"
            metadata = row.metadata_json if isinstance(row.metadata_json, dict) else {}
            row.metadata_json = {
                **metadata,
                "resolved_by_existing_verified_project_id": project.id,
                "resolved_by_existing_verified_project_slug": project.slug,
                "resolved_by_status": "verified",
            }
        if rows:
            self.session.flush()

    def _verified_project_for_pending_candidate(self, row: ProjectCandidateModel) -> ProjectModel | None:
        for slug in _verified_project_slug_candidates_for_pending(row.raw_name, row.normalized_name):
            project = self.session.scalar(
                select(ProjectModel).where(
                    ProjectModel.slug == slug,
                    ProjectModel.verification_status == "verified",
                    ProjectModel.deleted_at.is_(None),
                )
            )
            if project is not None:
                return project
        return None

    def _verified_project_for_name_alias(self, project_name: str) -> ProjectModel | None:
        for slug in _verified_project_slug_candidates_for_pending(project_name, None)[1:]:
            project = self.session.scalar(
                select(ProjectModel).where(
                    ProjectModel.slug == slug,
                    ProjectModel.verification_status == "verified",
                    ProjectModel.deleted_at.is_(None),
                )
            )
            if project is not None:
                return project
        return None

    def persist_acceptance(self, candidate: CandidateProject, decision: VerificationDecision) -> None:
        scan_run_id = self._scan_run_id_for(candidate, decision)
        candidate_row = self._upsert_candidate(candidate, decision, scan_run_id)
        slug = _slugify(decision.project_name)
        project = self.session.scalar(select(ProjectModel).where(ProjectModel.slug == slug))
        alias_project = None
        if project is None:
            alias_project = self._verified_project_for_name_alias(decision.project_name)
            if alias_project is not None:
                project = alias_project
                slug = alias_project.slug
        legacy_project = None
        if project is None and decision.project_name != candidate.name:
            legacy_slug = _slugify(candidate.name)
            if legacy_slug != slug:
                legacy_project = self.session.scalar(select(ProjectModel).where(ProjectModel.slug == legacy_slug))
                project = legacy_project
        if project is None:
            new_project = ProjectModel(
                slug=slug,
                canonical_name=decision.project_name,
                first_seen_at=decision.verified_at,
            )
            project = self._insert_or_get(new_project, select(ProjectModel).where(ProjectModel.slug == slug))

        reused_alias_project = alias_project is not None and alias_project.id == project.id
        canonical_name = project.canonical_name if reused_alias_project and project.canonical_name else decision.project_name
        project.slug = slug
        project.canonical_name = canonical_name
        if legacy_project is None and decision.project_name != candidate.name:
            legacy_slug = _slugify(candidate.name)
            if legacy_slug != slug:
                legacy_project = self.session.scalar(select(ProjectModel).where(ProjectModel.slug == legacy_slug))
        if legacy_project is not None and legacy_project.id != project.id:
            legacy_project.duplicate_of_project_id = project.id
            legacy_project.deleted_at = datetime.now(UTC)
            legacy_project.freshness_status = "duplicate"
            legacy_project.tracking_decision = "archive"
        project.primary_chain = decision.primary_chain
        project.category = decision.lifecycle_stage
        project.summary = _project_summary_from_evidence(candidate.evidence) or project.summary
        project.website_url = _primary_project_profile_source_url(candidate.evidence) or project.website_url
        project.x_handle = _x_handle_from_evidence(candidate.evidence) or project.x_handle
        project.status = "active"
        project.risk_level = decision.risk_level
        project.current_score = Decimal(str(decision.current_score)) if decision.current_score is not None else None
        project.confidence = Decimal("0.80")
        project.last_analyzed_at = decision.verified_at
        project.verification_status = decision.verification_status
        project.freshness_status = decision.freshness_status
        project.verified_at = decision.verified_at
        project.verification_method = candidate.verification_method or "rules_cross_source_review"
        project.discovery_source_url = decision.verified_source_url
        project.tracking_decision = decision.tracking_decision
        project.verification_run_id = candidate.run_id

        candidate_row.project_id = project.id
        candidate_row.decision_status = decision.verification_status
        self._mark_pending_duplicates_resolved(
            normalized_name=_slugify(decision.project_name),
            project_id=project.id,
            decision=decision,
        )
        decision.project_id = project.id
        decision.candidate_id = candidate_row.id
        for item in candidate.evidence:
            content_hash = _evidence_hash(item)
            existing = self.session.scalar(
                select(EvidenceItemModel).where(
                    EvidenceItemModel.project_id == project.id,
                    EvidenceItemModel.content_hash == content_hash,
                )
            )
            if existing is not None:
                continue
            new_evidence = EvidenceItemModel(
                project_id=project.id,
                candidate_id=candidate_row.id,
                evidence_type="discovery",
                claim_type=item.supports_fact or decision.lifecycle_stage or "other",
                quote_text=item.quote_text,
                claim=item.claim or decision.reason,
                credibility_score=Decimal("0.80") if item.source_url else Decimal("0.20"),
                captured_at=item.captured_at,
                source_url=item.source_url,
                content_hash=content_hash,
            )
            self._insert_or_get(
                new_evidence,
                select(EvidenceItemModel).where(
                    EvidenceItemModel.project_id == project.id,
                    EvidenceItemModel.content_hash == content_hash,
                ),
            )

        analysis = self._upsert_analysis(
            scan_run_id=scan_run_id,
            candidate_id=candidate_row.id,
            project_id=project.id,
            candidate=candidate,
            decision=decision,
            allow_promote_project_analysis=True,
        )
        self._upsert_opportunity(
            scan_run_id=scan_run_id,
            project=project,
            candidate=candidate,
            decision=decision,
            analysis=analysis,
        )
        self.session.flush()
        project.verification_audit_id = analysis.id
        decision.analysis_id = analysis.id

    def _upsert_opportunity(
        self,
        *,
        scan_run_id: int,
        project: ProjectModel,
        candidate: CandidateProject,
        decision: VerificationDecision,
        analysis: AnalysisModel,
    ) -> OpportunityModel | None:
        opportunity_fact = _primary_actionable_opportunity_fact(candidate.evidence)
        if opportunity_fact is None:
            return None
        fingerprint = _hash_text(
            json.dumps(
                {
                    "project_id": project.id,
                    "scan_run_id": scan_run_id,
                    "opportunity_fact": opportunity_fact,
                    "source_url": _primary_profile_source_url(candidate.evidence),
                },
                sort_keys=True,
                ensure_ascii=False,
            )
        )
        existing = self.session.scalar(
            select(OpportunityModel).where(
                OpportunityModel.project_id == project.id,
                OpportunityModel.scan_run_id == scan_run_id,
                OpportunityModel.fingerprint == fingerprint,
            )
        )
        decision_json = (candidate.verification_audit or {}).get("decision_json") or {}
        if existing is None:
            existing = self._insert_or_get(
                OpportunityModel(
                    project_id=project.id,
                    scan_run_id=scan_run_id,
                    analysis_id=analysis.id,
                    fingerprint=fingerprint,
                    opportunity_type=opportunity_fact,
                    title=_opportunity_title(candidate=candidate, decision=decision, opportunity_fact=opportunity_fact),
                    status="discovered",
                ),
                select(OpportunityModel).where(
                    OpportunityModel.project_id == project.id,
                    OpportunityModel.scan_run_id == scan_run_id,
                    OpportunityModel.fingerprint == fingerprint,
                ),
            )
        existing.analysis_id = analysis.id
        existing.opportunity_type = opportunity_fact
        existing.title = _opportunity_title(candidate=candidate, decision=decision, opportunity_fact=opportunity_fact)
        existing.thesis = decision.reason
        existing.why_now = decision_json.get("reason") or decision.reason
        existing.recommended_action = _recommended_action_for(opportunity_fact)
        existing.main_risks = ", ".join(decision_json.get("risk_flags") or []) or decision.risk_level
        existing.risk_level = decision.risk_level
        existing.confidence = Decimal("0.80")
        existing.priority = _priority_for_decision(decision)
        existing.status = "discovered"
        existing.detected_at = decision.verified_at
        existing.last_verified_at = decision.verified_at
        existing.evidence_ids_json = {"source_urls": [item.source_url for item in candidate.evidence if item.source_url]}
        existing.disclaimer = "仅记录已核验机会证据，不构成收益承诺。"
        existing.deleted_at = None
        return existing

    def _scan_run_id_for(self, candidate: CandidateProject, decision: VerificationDecision) -> int:
        run_id = candidate.run_id or "unknown"
        scan_run_id = self._scan_run_ids.get(run_id)
        if scan_run_id is not None:
            return scan_run_id
        return self.record_scan_run(run_id, decision.payload_hash or _candidate_hash(candidate))

    def _upsert_candidate(
        self,
        candidate: CandidateProject,
        decision: VerificationDecision,
        scan_run_id: int,
    ) -> ProjectCandidateModel:
        fingerprint = _candidate_fingerprint(candidate)
        normalized_name = _slugify(candidate.name)
        existing = self.session.scalar(
            select(ProjectCandidateModel).where(ProjectCandidateModel.candidate_fingerprint == fingerprint)
        )
        if existing is None:
            existing = self.session.scalar(
                select(ProjectCandidateModel)
                .where(
                    ProjectCandidateModel.normalized_name == normalized_name,
                    ProjectCandidateModel.decision_status == "pending_ai_review",
                    ProjectCandidateModel.project_id.is_(None),
                )
                .order_by(ProjectCandidateModel.updated_at.asc(), ProjectCandidateModel.id.asc())
            )
        if existing is None:
            new_candidate = ProjectCandidateModel(
                scan_run_id=scan_run_id,
                candidate_fingerprint=fingerprint,
                raw_name=candidate.name,
                normalized_name=normalized_name,
                candidate_url=next((item.source_url for item in candidate.evidence if item.source_url), None),
                platform=candidate.source,
                confidence=Decimal("0.80"),
            )
            existing = self._insert_or_get(
                new_candidate,
                select(ProjectCandidateModel).where(ProjectCandidateModel.candidate_fingerprint == fingerprint),
            )
        existing.candidate_fingerprint = fingerprint
        existing.decision_status = decision.verification_status
        existing.reason = decision.reason
        existing.metadata_json = {
            "run_id": candidate.run_id,
            "rejection_rule_id": decision.rejection_rule_id,
            "freshness_status": decision.freshness_status,
            "tracking_decision": decision.tracking_decision,
            "payload_hash": decision.payload_hash or _candidate_hash(candidate),
        }
        self._candidate_ids[fingerprint] = existing.id
        return existing

    def _mark_pending_duplicates_resolved(
        self,
        *,
        normalized_name: str,
        project_id: int,
        decision: VerificationDecision,
    ) -> None:
        rows = list(
            self.session.scalars(
                select(ProjectCandidateModel).where(
                    ProjectCandidateModel.normalized_name == normalized_name,
                    ProjectCandidateModel.decision_status == "pending_ai_review",
                    ProjectCandidateModel.project_id.is_(None),
                )
            )
        )
        for row in rows:
            row.project_id = project_id
            row.decision_status = decision.verification_status
            row.reason = decision.reason
            metadata = row.metadata_json if isinstance(row.metadata_json, dict) else {}
            row.metadata_json = {
                **metadata,
                "resolved_by_project_id": project_id,
                "resolved_by_run_id": decision.run_id,
                "resolved_by_status": decision.verification_status,
            }

    def _upsert_raw_candidate(
        self,
        candidate: RawDiscoveryCandidate,
        scan_run_id: int,
    ) -> ProjectCandidateModel:
        fingerprint = _raw_candidate_fingerprint(candidate)
        normalized_name = _slugify(candidate.name)
        existing = self.session.scalar(
            select(ProjectCandidateModel).where(ProjectCandidateModel.candidate_fingerprint == fingerprint)
        )
        if existing is None:
            existing = self.session.scalar(
                select(ProjectCandidateModel)
                .where(
                    ProjectCandidateModel.normalized_name == normalized_name,
                )
                .order_by(ProjectCandidateModel.updated_at.asc(), ProjectCandidateModel.id.asc())
            )
        if existing is None:
            new_candidate = ProjectCandidateModel(
                scan_run_id=scan_run_id,
                candidate_fingerprint=fingerprint,
                raw_name=candidate.name,
                normalized_name=normalized_name,
                candidate_url=next((item.source_url for item in candidate.evidence if item.source_url), None),
                platform=candidate.source,
                confidence=Decimal("0.20"),
                decision_status="pending_ai_review",
            )
            existing = self._insert_or_get(
                new_candidate,
                select(ProjectCandidateModel).where(ProjectCandidateModel.candidate_fingerprint == fingerprint),
            )
        existing.scan_run_id = existing.scan_run_id or scan_run_id
        existing.raw_name = candidate.name
        existing.normalized_name = normalized_name
        existing.candidate_url = existing.candidate_url or next((item.source_url for item in candidate.evidence if item.source_url), None)
        existing.platform = candidate.source
        existing.confidence = existing.confidence or Decimal("0.20")
        if existing.decision_status in {"new", "unverified"}:
            existing.decision_status = "pending_ai_review"
        existing.reason = "原始发现候选已入库，等待 AI/智能体核验。"
        existing.metadata_json = {
            "run_id": candidate.run_id,
            "raw_candidate": candidate.model_dump(mode="json", exclude_none=True),
        }
        return existing

    def _pending_raw_candidate_item(self, row: ProjectCandidateModel) -> PendingRawCandidateItem:
        metadata = row.metadata_json or {}
        raw_payload = metadata.get("raw_candidate") if isinstance(metadata, dict) else None
        if isinstance(raw_payload, dict):
            raw_candidate = RawDiscoveryCandidate.model_validate(raw_payload)
        else:
            raw_candidate = RawDiscoveryCandidate(
                name=row.raw_name,
                source=row.platform or "unknown",
                run_id=metadata.get("run_id") if isinstance(metadata, dict) else None,
                evidence=[],
            )
        return PendingRawCandidateItem(
            candidate_id=row.id,
            raw_name=row.raw_name,
            candidate_url=row.candidate_url,
            platform=row.platform,
            decision_status=row.decision_status,
            run_id=metadata.get("run_id") if isinstance(metadata, dict) else raw_candidate.run_id,
            updated_at=row.updated_at,
            raw_candidate=raw_candidate,
        )

    def _upsert_analysis(
        self,
        *,
        scan_run_id: int,
        candidate_id: int | None,
        project_id: int | None,
        candidate: CandidateProject,
        decision: VerificationDecision,
        allow_promote_project_analysis: bool,
    ) -> AnalysisModel | None:
        where_clause = [
            AnalysisModel.scan_run_id == scan_run_id,
            AnalysisModel.analysis_type == "local_discovery_verification",
            AnalysisModel.analyzer_version == "v1",
        ]
        if project_id is not None:
            where_clause.append(AnalysisModel.project_id == project_id)
        else:
            where_clause.append(AnalysisModel.candidate_id == candidate_id)
        existing = self.session.scalar(select(AnalysisModel).where(*where_clause))
        if existing is not None and project_id is None and existing.project_id is not None:
            return None
        candidate_existing = None
        if allow_promote_project_analysis and project_id is not None and candidate_id is not None:
            candidate_existing = self.session.scalar(
                select(AnalysisModel).where(
                    AnalysisModel.scan_run_id == scan_run_id,
                    AnalysisModel.analysis_type == "local_discovery_verification",
                    AnalysisModel.analyzer_version == "v1",
                    AnalysisModel.candidate_id == candidate_id,
                )
            )
            if existing is None:
                existing = candidate_existing
        audit = candidate.verification_audit or {}
        if existing is None:
            new_analysis = AnalysisModel(
                project_id=project_id,
                candidate_id=candidate_id,
                scan_run_id=scan_run_id,
                analysis_type="local_discovery_verification",
                analyzer_version="v1",
                model_provider=audit.get("provider") or "rules",
                model_name=audit.get("model") or "rules",
                input_hash=audit.get("input_hash"),
                status="complete",
                confidence=Decimal("0.80") if decision.verification_status == "verified" else Decimal("0.40"),
                summary=decision.reason,
                review_status="agent_reviewed" if audit else "rules_only",
            )
            existing = self._insert_or_get(new_analysis, select(AnalysisModel).where(*where_clause))
        if existing.project_id is None and project_id is not None:
            existing.project_id = project_id
        if existing.candidate_id is None and candidate_id is not None and candidate_existing is None:
            existing.candidate_id = candidate_id
        existing.model_provider = audit.get("provider") or "rules"
        existing.model_name = audit.get("model") or "rules"
        existing.input_hash = audit.get("input_hash")
        existing.status = "complete"
        existing.confidence = Decimal("0.80") if decision.verification_status == "verified" else Decimal("0.40")
        existing.summary = decision.reason
        existing.review_status = "agent_reviewed" if audit else "rules_only"
        existing.result_json = decision.model_dump(mode="json")
        existing.citations_json = {"evidence_urls": [item.source_url for item in candidate.evidence if item.source_url]}
        self.session.flush()
        return existing

    def _upsert_candidate_review_result_analysis(
        self,
        *,
        scan_run_id: int,
        candidate_id: int,
        result: CandidateReviewResult,
        payload_hash: str,
    ) -> AnalysisModel:
        where_clause = [
            AnalysisModel.scan_run_id == scan_run_id,
            AnalysisModel.candidate_id == candidate_id,
            AnalysisModel.analysis_type == "candidate_review_result",
            AnalysisModel.analyzer_version == "v1",
        ]
        existing = self.session.scalar(select(AnalysisModel).where(*where_clause))
        if existing is None:
            existing = self._insert_or_get(
                AnalysisModel(
                    candidate_id=candidate_id,
                    scan_run_id=scan_run_id,
                    analysis_type="candidate_review_result",
                    analyzer_version="v1",
                    model_provider="external_review",
                    model_name=result.reviewed_by,
                    input_hash=payload_hash,
                    status="complete",
                    review_status="agent_reviewed",
                ),
                select(AnalysisModel).where(*where_clause),
            )
        result_payload = result.model_dump(mode="json")
        existing.project_id = None
        existing.candidate_id = candidate_id
        existing.model_provider = "external_review"
        existing.model_name = result.reviewed_by
        existing.input_hash = payload_hash
        existing.output_hash = _hash_text(json.dumps(result_payload, sort_keys=True, ensure_ascii=False))
        existing.status = "complete"
        existing.confidence = Decimal("0.20") if result.status == "rejected" else Decimal("0.40")
        existing.summary = result.reason
        existing.review_status = "agent_reviewed"
        existing.result_json = result_payload
        existing.citations_json = {"evidence_urls": result.evidence_urls}
        self.session.flush()
        return existing

    def _insert_or_get(self, model, lookup):
        try:
            with self.session.begin_nested():
                self.session.add(model)
                self.session.flush()
            return model
        except IntegrityError:
            existing = self.session.scalar(lookup)
            if existing is None:
                raise
            return existing


class DiscoveryService:
    def __init__(
        self,
        *,
        script_provider: ScriptDiscoveryProvider | None = None,
        ai_verifier: AiProjectVerifier | None = None,
        repository: DiscoveryRepository | None = None,
    ) -> None:
        self.script_provider = script_provider or EmptyScriptDiscoveryProvider()
        self.ai_verifier = ai_verifier or EvidenceBasedAiVerifier()
        self.repository = repository or discovery_repository

    def run_once(self) -> DiscoveryRunResult:
        candidates = self.script_provider.discover()
        return self.review_candidates(candidates)

    def review_candidates(self, candidates: list[CandidateProject]) -> DiscoveryRunResult:
        decisions: list[VerificationDecision] = []
        accepted_count = 0
        rejected_count = 0

        for candidate in candidates:
            decision = self.ai_verifier.verify(candidate)
            decision.payload_hash = _candidate_hash(candidate)
            decision.run_id = candidate.run_id
            self.repository.record_scan_run(candidate.run_id or "unknown", decision.payload_hash)
            decisions.append(decision)
            self.repository.record_decision(candidate, decision)
            if decision.verification_status == "verified" and decision.should_continue:
                self.repository.persist_acceptance(candidate, decision)
                accepted_count += 1
            else:
                rejected_count += 1

        return DiscoveryRunResult(
            discovered_count=len(candidates),
            accepted_count=accepted_count,
            rejected_count=rejected_count,
            decisions=decisions,
        )

    def record_candidate_review_results(self, results: list[CandidateReviewResult]) -> CandidateReviewWriteResult:
        return self.repository.record_candidate_review_results(results)


discovery_repository = InMemoryDiscoveryRepository()
discovery_service = DiscoveryService(repository=discovery_repository)


def _is_x_url(source_url: str | None) -> bool:
    if not source_url:
        return False
    hostname = (urlparse(source_url).hostname or "").lower()
    return hostname in {"x.com", "www.x.com", "twitter.com", "www.twitter.com"}


def _candidate_fingerprint(candidate: CandidateProject) -> str:
    return _hash_text(candidate.idempotency_key or _candidate_hash(candidate))


def _candidate_hash(candidate: CandidateProject) -> str:
    return _hash_text(candidate.model_dump_json(exclude_none=True))


def _raw_candidate_fingerprint(candidate: RawDiscoveryCandidate) -> str:
    stable_key = candidate.idempotency_key or json.dumps(
        {
            "normalized_name": _slugify(candidate.name),
            "source_url": next((item.source_url for item in candidate.evidence if item.source_url), None),
        },
        sort_keys=True,
        ensure_ascii=False,
    )
    return _hash_text(f"raw-candidate:{stable_key}")


def _raw_candidate_hash(candidate: RawDiscoveryCandidate) -> str:
    return _hash_text(candidate.model_dump_json(exclude_none=True))


def _candidate_review_result_hash(result: CandidateReviewResult) -> str:
    return _hash_text(result.model_dump_json(exclude_none=True))


def _evidence_hash(evidence: DiscoveryEvidence) -> str:
    return _hash_text(
        json.dumps(
            {
                "source_url": evidence.source_url,
                "quote_text": evidence.quote_text,
                "supports_fact": evidence.supports_fact,
                "claim": evidence.claim,
            },
            sort_keys=True,
            ensure_ascii=False,
        )
    )


def _hash_text(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _audit_rejection(candidate: CandidateProject) -> VerificationDecision | None:
    if candidate.verification_method != "local_agent_cross_source_review":
        return None
    audit = candidate.verification_audit
    if not audit:
        return _reject(candidate, "missing_ai_audit", "本地 AI/智能体核验缺少审计记录。")
    if audit.get("provider") == "disabled" or audit.get("degradation_status") in {"rules_only", "failed"}:
        return _reject(candidate, "invalid_ai_audit", "本地 AI/智能体核验审计显示为禁用或降级失败。")
    required = {"provider", "model", "started_at", "completed_at", "input_hash", "decision_json", "degradation_status", "run_id"}
    if not required.issubset(audit.keys()):
        return _reject(candidate, "missing_ai_audit", "本地 AI/智能体核验审计字段不完整。")
    if audit.get("run_id") != candidate.run_id:
        return _reject(candidate, "invalid_ai_audit", "本地 AI/智能体核验审计 run_id 与候选不一致。")
    decision_json = audit.get("decision_json") or {}
    if decision_json.get("decision") != "verified":
        return _reject(candidate, "invalid_ai_audit", "本地 AI/智能体核验审计未给出 verified 决策。")
    if audit.get("input_hash") != _candidate_review_input_hash(candidate):
        return _reject(candidate, "invalid_ai_audit", "本地 AI/智能体核验审计 input_hash 与候选 payload 不匹配。")
    return None


def _candidate_review_input_hash(candidate: CandidateProject) -> str:
    payload = {
        "name": candidate.name,
        "source": candidate.source,
        "run_id": candidate.run_id,
        "idempotency_key": candidate.idempotency_key,
        "verification_method": candidate.verification_method,
        "evidence": [item.model_dump(mode="json", exclude_none=True) for item in candidate.evidence],
    }
    return _hash_text(json.dumps(payload, sort_keys=True, ensure_ascii=False))


def _decision_project_name(candidate: CandidateProject) -> str:
    decision_json = (candidate.verification_audit or {}).get("decision_json") or {}
    for key in ("project_name", "canonical_project_name", "canonical_name"):
        value = str(decision_json.get(key) or "").strip()
        if value:
            return value
    return candidate.name


def _campaign_title_decision(candidate: CandidateProject) -> VerificationDecision | None:
    decision_json = (candidate.verification_audit or {}).get("decision_json") or {}
    canonical = _explicit_canonical_project_name(decision_json)
    if _looks_like_campaign_title(candidate.name) and not canonical:
        return _reject(
            candidate,
            "campaign_title_without_canonical_project_name",
            "候选名称像活动标题，AI/智能体审核必须显式提供 project_name/canonical_project_name，不能把活动标题当项目名入库。",
        )
    if canonical and _looks_like_campaign_title(canonical):
        return _reject(
            candidate,
            "campaign_title_as_project_name",
            "AI/智能体审核给出的项目名仍像活动标题，必须写入项目本身名称。",
        )
    return None


def _explicit_canonical_project_name(decision_json: dict) -> str:
    for key in ("project_name", "canonical_project_name", "canonical_name"):
        value = str(decision_json.get(key) or "").strip()
        if value:
            return value
    return ""


def _looks_like_campaign_title(value: str | None) -> bool:
    return bool(
        re.search(
            r"\b(testnet rewards program|rewards program|potential airdrop|airdrop campaign|point farming|points campaign|incentive campaign|reward tasks)\b",
            value or "",
            flags=re.IGNORECASE,
        )
    )


def _evidence_has_required_fields(evidence: DiscoveryEvidence) -> bool:
    return all(
        [
            evidence.source_url,
            evidence.quote_text.strip(),
            evidence.claim and evidence.claim.strip(),
            evidence.captured_at,
            evidence.access_status,
        ]
    )


def _verified_source_evidence(
    evidence: list[DiscoveryEvidence],
    verifier: EvidenceSourceVerifier,
) -> tuple[list[DiscoveryEvidence], EvidenceSourceCheck | None]:
    verified: list[DiscoveryEvidence] = []
    first_check: EvidenceSourceCheck | None = None
    for item in evidence:
        check = verifier.verify(item)
        if first_check is None:
            first_check = check
        if check.status == "verified":
            verified.append(item)
    return verified, first_check


def _source_type_decision(candidate: CandidateProject, evidence: list[DiscoveryEvidence]) -> VerificationDecision | None:
    unsupported = sorted(
        {
            (item.source_type or "").strip().lower()
            for item in evidence
            if not _source_type_allowed_for_fact(item)
        }
    )
    if unsupported:
        return _reject(
            candidate,
            "unsupported_source_type",
            f"证据来源类型不在生产白名单内：{'、'.join(unsupported)}。",
        )
    return None


def _source_type_allowed_for_fact(evidence: DiscoveryEvidence) -> bool:
    source_type = (evidence.source_type or "").strip().lower()
    if source_type in VERIFIED_SOURCE_TYPES:
        return True
    return evidence.supports_fact in SPECIAL_FACT_SOURCE_TYPES.get(source_type, set())


def _lifecycle_evidence_decision(candidate: CandidateProject, evidence: list[DiscoveryEvidence]) -> VerificationDecision | None:
    decision_json = (candidate.verification_audit or {}).get("decision_json") or {}
    lifecycle_stage = str(decision_json.get("lifecycle_stage") or "unknown").strip().lower()
    facts = {item.supports_fact for item in evidence}
    if lifecycle_stage not in {"mainnet", "testnet", "prelaunch", "unknown", "archived"}:
        return _reject(
            candidate,
            "invalid_lifecycle_stage",
            f"AI 审核 lifecycle_stage 非法：{decision_json.get('lifecycle_stage')}。",
        )
    if lifecycle_stage == "mainnet" and "mainnet_status" not in facts:
        return _reject(
            candidate,
            "lifecycle_evidence_mismatch",
            "AI 审核标记 mainnet，但已回读证据缺少 mainnet_status。",
        )
    if lifecycle_stage == "testnet" and "testnet_status" not in facts:
        return _reject(
            candidate,
            "lifecycle_evidence_mismatch",
            "AI 审核标记 testnet，但已回读证据缺少 testnet_status。",
        )
    return None


def _is_blocked_source_host(hostname: str) -> bool:
    host = hostname.lower().strip(".")
    if host.endswith((".invalid", ".localhost")) or host in {"localhost", "0.0.0.0"}:
        return True
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError:
        return True
    for info in infos:
        address = info[4][0]
        try:
            ip = ipaddress.ip_address(address)
        except ValueError:
            return True
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
            return True
    return False


def _special_fact_decision(candidate: CandidateProject, evidence: list[DiscoveryEvidence]) -> VerificationDecision | None:
    facts = {item.supports_fact for item in evidence}
    if "conflicting" in facts:
        return _reject(
            candidate,
            "conflicting_evidence",
            "证据互相冲突，不能进入公开推荐。",
            verification_status="conflicting",
            freshness_status="unknown",
            tracking_decision="watch",
        )
    if "mainnet_status" in facts and "testnet_status" in facts:
        return _reject(
            candidate,
            "mainnet_supersedes_testnet",
            "已有主网证据，旧测试网机会必须归档或过期。",
            lifecycle_stage="mainnet",
            freshness_status="expired",
            tracking_decision="archive",
        )
    if "airdrop_negative_rumor" in facts:
        return _reject(
            candidate,
            "community_rumor_only",
            "空投负面信息只有社区传闻，不能停止跟踪。",
            verification_status="conflicting",
            freshness_status="fresh",
            tracking_decision="watch",
        )
    if "airdrop_negative_roi" in facts:
        return _reject(
            candidate,
            "airdrop_negative_roi_verified",
            "官方、链上或结算证据证明空投反撸或负收益，停止继续跟踪。",
            verification_status="rejected",
            freshness_status="fresh",
            tracking_decision="stop_tracking",
        )
    return None


def _profile_gate_decision(candidate: CandidateProject, evidence: list[DiscoveryEvidence]) -> VerificationDecision | None:
    facts = {item.supports_fact for item in evidence}
    if "project_exists" not in facts:
        return _reject(
            candidate,
            "missing_project_identity_evidence",
            "缺少项目存在证据，不能标记为已核验项目。",
        )
    return None


def _primary_profile_source_url(evidence: list[DiscoveryEvidence]) -> str | None:
    for fact in (
        "mining_reward",
        "mining_program",
        "airdrop_claim",
        "airdrop_program",
        "testnet_task",
        "incentive_program",
        "points_program",
        "campaign_window",
        "mainnet_status",
        "testnet_status",
        "network_params",
        "chain_status",
        "project_exists",
    ):
        for item in evidence:
            if item.supports_fact == fact and item.source_url:
                return item.source_url
    return None


def _project_summary_from_evidence(evidence: list[DiscoveryEvidence]) -> str | None:
    for item in evidence:
        if item.supports_fact == "project_exists" and item.claim and not _is_x_url(item.source_url):
            return item.claim.strip()
    for item in evidence:
        if item.supports_fact == "project_exists" and item.claim:
            return item.claim.strip()
    for item in evidence:
        if item.supports_fact == "project_exists" and item.quote_text and not _is_x_url(item.source_url):
            return item.quote_text.strip()
    for item in evidence:
        if item.supports_fact == "project_exists" and item.quote_text:
            return item.quote_text.strip()
    return None


def _primary_project_profile_source_url(evidence: list[DiscoveryEvidence]) -> str | None:
    for fact in ("project_exists", "mainnet_status", "testnet_status", "network_params", "chain_status"):
        for item in evidence:
            if item.supports_fact == fact and item.source_url and not _is_x_url(item.source_url):
                return item.source_url
    return None


def _x_handle_from_evidence(evidence: list[DiscoveryEvidence]) -> str | None:
    for item in evidence:
        if not _is_x_url(item.source_url):
            continue
        parsed = urlparse(item.source_url or "")
        handle = parsed.path.strip("/").split("/")[0]
        if handle and handle.lower() not in {"i", "home", "search"}:
            return f"@{handle}"
    return None


def _primary_actionable_opportunity_fact(evidence: list[DiscoveryEvidence]) -> str | None:
    for fact in (
        "airdrop_claim",
        "airdrop_program",
        "testnet_task",
        "points_program",
        "mining_reward",
        "mining_program",
        "incentive_program",
        "campaign_window",
    ):
        if any(item.supports_fact == fact for item in evidence):
            return fact
    return None


def _opportunity_card_from_decision(
    *,
    project: ProjectSummary,
    candidate: CandidateProject,
    decision: VerificationDecision,
) -> OpportunityCard | None:
    opportunity_fact = _primary_actionable_opportunity_fact(candidate.evidence)
    if opportunity_fact is None:
        return None
    return OpportunityCard(
        project_slug=project.slug,
        project_name=project.canonical_name,
        opportunity_type=opportunity_fact,
        title=_opportunity_title(candidate=candidate, decision=decision, opportunity_fact=opportunity_fact),
        priority=_priority_for_decision(decision),
        risk_level=decision.risk_level,
        confidence=0.8,
        recommended_action=_recommended_action_for(opportunity_fact),
        status="discovered",
        tracking_decision=decision.tracking_decision or "track",
        lifecycle_stage=decision.lifecycle_stage,
        is_seed=False,
    )


def _opportunity_title(
    *,
    candidate: CandidateProject,
    decision: VerificationDecision,
    opportunity_fact: str,
) -> str:
    decision_json = (candidate.verification_audit or {}).get("decision_json") or {}
    explicit_title = str(decision_json.get("opportunity_title") or "").strip()
    if explicit_title:
        return explicit_title
    labels = {
        "airdrop_claim": "空投领取窗口",
        "airdrop_program": "空投/激励计划",
        "testnet_task": "测试网任务",
        "points_program": "积分计划",
        "mining_reward": "挖矿奖励",
        "mining_program": "挖矿计划",
        "incentive_program": "激励计划",
        "campaign_window": "活动窗口",
    }
    return f"{decision.project_name} {labels.get(opportunity_fact, '机会')}"


def _recommended_action_for(opportunity_fact: str) -> str:
    actions = {
        "airdrop_claim": "核对官方领取窗口、资格条件和反撸风险后再操作。",
        "airdrop_program": "跟踪官方任务、积分规则和截止时间。",
        "testnet_task": "按官方文档完成测试网任务，并保留地址与任务证据。",
        "points_program": "核对积分来源、倍率、截止时间和女巫规则。",
        "mining_reward": "确认官方挖矿规则、成本、锁定期和退出条件。",
        "mining_program": "确认官方挖矿规则、成本、锁定期和退出条件。",
        "incentive_program": "跟踪官方激励规则、资格条件和结算方式。",
        "campaign_window": "确认活动仍在有效期内，再决定是否参与。",
    }
    return actions.get(opportunity_fact, "继续核验官方机会规则。")


def _priority_for_decision(decision: VerificationDecision) -> int:
    score = int(decision.current_score or 0)
    if decision.tracking_decision == "track" and score >= 75:
        return 90
    if decision.tracking_decision == "track":
        return 70
    return 50


def _reject(
    candidate: CandidateProject,
    rule_id: str,
    reason: str,
    *,
    verification_status: str = "unverified",
    lifecycle_stage: str = "unknown",
    verified_source_url: str | None = None,
    freshness_status: str = "unknown",
    tracking_decision: str | None = None,
) -> VerificationDecision:
    return VerificationDecision(
        project_name=candidate.name,
        verification_status=verification_status,
        should_continue=False,
        lifecycle_stage=lifecycle_stage,
        reason=reason,
        verified_source_url=verified_source_url,
        freshness_status=freshness_status,
        tracking_decision=tracking_decision,
        rejection_rule_id=rule_id,
        run_id=candidate.run_id,
    )
