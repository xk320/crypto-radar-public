from datetime import UTC, datetime
from decimal import Decimal
from typing import Protocol
from urllib.parse import urlsplit, urlunsplit

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.models import Analysis as AnalysisModel
from app.models import EvidenceItem as EvidenceItemModel
from app.models import Opportunity as OpportunityModel
from app.models import ProjectCandidate as ProjectCandidateModel
from app.models import Project as ProjectModel
from app.schemas.opportunity import OpportunityCard, RoiRecord
from app.schemas.project import EvidenceItem, ProjectCandidateSummary, ProjectDetail, ProjectSummary, ScoreComponent
from app.services.discovery_service import discovery_repository
from app.services.seed_service import (
    seed_evidence_for,
    seed_opportunities,
    seed_project_detail,
    seed_project_summaries,
    seed_roi_records,
    seed_scores_for,
)

NON_PUBLIC_OPPORTUNITY_STATUSES = {"rejected", "expired"}
NON_PUBLIC_TRACKING_DECISIONS = {"stop_tracking", "archive", "stop", "skip"}
LIFECYCLE_STAGES = {"mainnet", "testnet", "prelaunch", "unknown"}


def _scan_repository():
    from app.services.scan_service import scan_repository

    return scan_repository


class ProjectReader(Protocol):
    def list_projects(
        self,
        *,
        chain: str | None,
        category: str | None,
        min_score: float | None,
        page: int,
        page_size: int,
    ) -> tuple[list[ProjectSummary], int]:
        ...

    def get_project(self, slug: str) -> ProjectDetail | None:
        ...

    def list_evidence(self, slug: str) -> list[EvidenceItem] | None:
        ...

    def list_scores(self, slug: str) -> list[ScoreComponent] | None:
        ...

    def list_opportunities(
        self,
        *,
        opportunity_type: str | None,
        page: int,
        page_size: int,
    ) -> tuple[list[OpportunityCard], int]:
        ...

    def list_candidates(
        self,
        *,
        status: str | None,
        page: int,
        page_size: int,
    ) -> tuple[list[ProjectCandidateSummary], int]:
        ...

    def count_candidate_statuses(self) -> dict[str, int]:
        ...


class SqlAlchemyProjectReader:
    def __init__(self, session: Session) -> None:
        self.session = session

    def list_projects(
        self,
        *,
        chain: str | None = None,
        category: str | None = None,
        min_score: float | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> tuple[list[ProjectSummary], int]:
        filters = _public_project_sql_filters()
        if chain:
            filters.append(ProjectModel.primary_chain == chain)
        if category:
            filters.append(ProjectModel.category == category)
        if min_score is not None:
            filters.append(ProjectModel.current_score >= Decimal(str(min_score)))

        total = self.session.scalar(select(func.count()).select_from(ProjectModel).where(*filters)) or 0
        rows = list(
            self.session.scalars(
                select(ProjectModel)
                .where(*filters)
                .order_by(ProjectModel.verified_at.desc(), ProjectModel.id.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        return [self._summary(row) for row in rows], total

    def get_project(self, slug: str) -> ProjectDetail | None:
        row = self.session.scalar(
            select(ProjectModel).where(
                ProjectModel.slug == slug,
                *_public_project_sql_filters(),
            )
        )
        if row is None:
            return None
        return ProjectDetail(
            **self._summary(row).model_dump(),
            summary=row.summary or f"{row.canonical_name} 已由本地自动化任务发现，并经证据门禁核验后进入公开项目库。",
            website_url=_public_display_url(row.website_url),
            x_handle=row.x_handle,
            opportunities=self._opportunities_for_project(row),
            evidence=self.list_evidence(slug) or [],
            score_components=self.list_scores(slug) or [],
        )

    def list_evidence(self, slug: str) -> list[EvidenceItem] | None:
        project = self.session.scalar(
            select(ProjectModel).where(
                ProjectModel.slug == slug,
                *_public_project_sql_filters(),
            )
        )
        if project is None:
            return None
        rows = list(
            self.session.scalars(
                select(EvidenceItemModel)
                .where(EvidenceItemModel.project_id == project.id)
                .order_by(EvidenceItemModel.captured_at.desc(), EvidenceItemModel.id.desc())
            )
        )
        return [
            EvidenceItem(
                evidence_type=row.evidence_type,
                claim_type=row.claim_type,
                quote_text=row.quote_text,
                claim=row.claim,
                source_url=_public_display_url(row.source_url),
                captured_at=row.captured_at,
                credibility_score=float(row.credibility_score) if row.credibility_score is not None else None,
                is_seed=False,
            )
            for row in rows
        ]

    def list_scores(self, slug: str) -> list[ScoreComponent] | None:
        row = self.session.scalar(
            select(ProjectModel).where(
                ProjectModel.slug == slug,
                *_public_project_sql_filters(),
            )
        )
        if row is None:
            return None
        return _score_components_for_public_project(self._summary(row), lifecycle_stage=self._lifecycle_stage_for_project(row))

    def list_opportunities(
        self,
        *,
        opportunity_type: str | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> tuple[list[OpportunityCard], int]:
        public_project_ids = select(ProjectModel.id).where(
            *_public_project_sql_filters(),
        )
        filters = [
            OpportunityModel.project_id.in_(public_project_ids),
            OpportunityModel.deleted_at.is_(None),
            OpportunityModel.status.not_in(NON_PUBLIC_OPPORTUNITY_STATUSES),
        ]
        if opportunity_type:
            filters.append(OpportunityModel.opportunity_type == opportunity_type)
        rows = list(
            self.session.execute(
                select(OpportunityModel, ProjectModel)
                .join(ProjectModel, ProjectModel.id == OpportunityModel.project_id)
                .where(*filters)
                .order_by(OpportunityModel.priority.desc(), OpportunityModel.last_verified_at.desc(), OpportunityModel.id.desc())
            )
        )
        cards = _dedupe_opportunities([self._opportunity_card(opportunity, project) for opportunity, project in rows])
        total = len(cards)
        start = (page - 1) * page_size
        end = start + page_size
        return cards[start:end], total

    def list_candidates(
        self,
        *,
        status: str | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> tuple[list[ProjectCandidateSummary], int]:
        filters = []
        if status:
            filters.append(ProjectCandidateModel.decision_status == status)
        total = self.session.scalar(select(func.count()).select_from(ProjectCandidateModel).where(*filters)) or 0
        rows = list(
            self.session.scalars(
                select(ProjectCandidateModel)
                .where(*filters)
                .order_by(ProjectCandidateModel.updated_at.desc(), ProjectCandidateModel.id.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        return [self._candidate_summary(row) for row in rows], total

    def count_candidate_statuses(self) -> dict[str, int]:
        rows = self.session.execute(
            select(ProjectCandidateModel.decision_status, func.count())
            .group_by(ProjectCandidateModel.decision_status)
        )
        return {str(status): int(count) for status, count in rows if status}

    def request_candidate_codex_review(self, candidate_id: int) -> ProjectCandidateSummary | None:
        row = self.session.get(ProjectCandidateModel, candidate_id)
        if row is None:
            return None
        now = datetime.now(UTC)
        metadata = row.metadata_json if isinstance(row.metadata_json, dict) else {}
        row.metadata_json = {
            **metadata,
            "codex_review_requested_at": now.isoformat(),
            "codex_review_requested_by": "web_candidate_review_page",
            "codex_review_priority": True,
        }
        if row.decision_status in {"new", "unverified"}:
            row.decision_status = "pending_ai_review"
        row.reason = "已交给 Codex 处理队列，等待本地 AI/智能体读取证据并给出入库、关联或拒绝结论。"
        row.updated_at = now
        self.session.flush()
        return self._candidate_summary(row)

    def request_candidate_manual_review(self, candidate_id: int) -> ProjectCandidateSummary | None:
        return self.request_candidate_codex_review(candidate_id)

    def _opportunity_card(self, opportunity: OpportunityModel, project: ProjectModel) -> OpportunityCard:
        return OpportunityCard(
            project_slug=project.slug,
            project_name=project.canonical_name,
            opportunity_type=opportunity.opportunity_type,
            title=opportunity.title,
            priority=opportunity.priority,
            risk_level=opportunity.risk_level,
            confidence=float(opportunity.confidence) if opportunity.confidence is not None else None,
            deadline_at=opportunity.deadline_at,
            expected_cost_amount=float(opportunity.expected_cost_amount) if opportunity.expected_cost_amount is not None else None,
            expected_reward_text=opportunity.expected_reward_text,
            recommended_action=opportunity.recommended_action or "继续核验官方机会规则。",
            status=opportunity.status,
            tracking_decision=project.tracking_decision or "track",
            lifecycle_stage=self._lifecycle_stage_for_project(project),
            is_seed=False,
        )

    def _opportunities_for_project(self, project: ProjectModel) -> list[OpportunityCard]:
        rows = list(
            self.session.scalars(
                select(OpportunityModel)
                .where(
                    OpportunityModel.project_id == project.id,
                    OpportunityModel.deleted_at.is_(None),
                    OpportunityModel.status.not_in(NON_PUBLIC_OPPORTUNITY_STATUSES),
                )
                .order_by(OpportunityModel.priority.desc(), OpportunityModel.last_verified_at.desc(), OpportunityModel.id.desc())
            )
        )
        return _dedupe_opportunities([self._opportunity_card(opportunity, project) for opportunity in rows])

    def _summary(self, row: ProjectModel) -> ProjectSummary:
        evidence_count = self.session.scalar(
            select(func.count()).select_from(EvidenceItemModel).where(EvidenceItemModel.project_id == row.id)
        ) or 0
        candidate_id = None
        if row.verification_audit_id is not None:
            candidate_id = self.session.scalar(select(AnalysisModel.candidate_id).where(AnalysisModel.id == row.verification_audit_id))
        return ProjectSummary(
            project_id=row.id,
            candidate_id=candidate_id,
            analysis_id=row.verification_audit_id,
            slug=row.slug,
            canonical_name=row.canonical_name,
            primary_chain=row.primary_chain,
            category=row.category,
            current_score=float(row.current_score) if row.current_score is not None else None,
            risk_level=row.risk_level,
            confidence=float(row.confidence) if row.confidence is not None else None,
            evidence_count=evidence_count,
            last_analyzed_at=row.last_analyzed_at,
            recommendation=row.tracking_decision,
            is_seed=False,
            verification_status=row.verification_status,
            freshness_status=row.freshness_status,
            verified_at=row.verified_at,
            verification_method=row.verification_method,
            tracking_decision=row.tracking_decision,
            verification_run_id=row.verification_run_id,
            source_url=_public_display_url(row.discovery_source_url),
        )

    def _candidate_summary(self, row: ProjectCandidateModel) -> ProjectCandidateSummary:
        metadata = row.metadata_json or {}
        return ProjectCandidateSummary(
            candidate_id=row.id,
            raw_name=row.raw_name,
            normalized_name=row.normalized_name,
            candidate_url=row.candidate_url,
            platform=row.platform,
            confidence=float(row.confidence) if row.confidence is not None else None,
            decision_status=row.decision_status,
            reason=row.reason,
            run_id=metadata.get("run_id"),
            discovered_at=row.created_at,
            updated_at=row.updated_at,
        )

    def _lifecycle_stage_for_project(self, project: ProjectModel) -> str:
        category = (project.category or "").strip().lower()
        if category in LIFECYCLE_STAGES:
            return category
        result = None
        if project.verification_audit_id is not None:
            result = self.session.scalar(select(AnalysisModel.result_json).where(AnalysisModel.id == project.verification_audit_id))
        if not isinstance(result, dict):
            result = self.session.scalar(
                select(AnalysisModel.result_json)
                .where(AnalysisModel.project_id == project.id, AnalysisModel.status == "complete")
                .order_by(AnalysisModel.created_at.desc(), AnalysisModel.id.desc())
                .limit(1)
            )
        lifecycle = str(result.get("lifecycle_stage", "")).strip().lower() if isinstance(result, dict) else ""
        return lifecycle if lifecycle in LIFECYCLE_STAGES else "unknown"


class ProjectService:
    def __init__(self, reader: ProjectReader | None = None) -> None:
        self.reader = reader

    def list_projects(
        self,
        *,
        chain: str | None = None,
        category: str | None = None,
        min_score: float | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> tuple[list[ProjectSummary], int]:
        if self.reader is not None:
            return self.reader.list_projects(
                chain=chain,
                category=category,
                min_score=min_score,
                page=page,
                page_size=page_size,
            )
        projects = _dedupe_projects_by_slug(
            [
                project
                for project in [*discovery_repository.accepted_projects, *_scan_repository().projects, *seed_project_summaries()]
                if _is_public_verified_project(project)
            ]
        )
        if chain:
            projects = [project for project in projects if project.primary_chain == chain]
        if category:
            projects = [project for project in projects if project.category == category]
        if min_score is not None:
            projects = [project for project in projects if project.current_score is not None and project.current_score >= min_score]
        total = len(projects)
        start = (page - 1) * page_size
        end = start + page_size
        return [_public_project_summary(project) for project in projects[start:end]], total

    def get_project(self, slug: str) -> ProjectDetail | None:
        if self.reader is not None:
            return self.reader.get_project(slug)
        discovered = _discovered_project_detail(slug)
        if discovered is not None:
            return discovered
        scanned = _scanned_project_detail(slug)
        if scanned is not None and scanned.verification_status == "verified":
            return scanned
        if slug not in _public_verified_project_slugs():
            return None
        try:
            return seed_project_detail(slug)
        except KeyError:
            return None

    def list_evidence(self, slug: str) -> list[EvidenceItem] | None:
        if self.reader is not None:
            return self.reader.list_evidence(slug)
        discovered = discovery_repository.project_evidence.get(slug)
        discovered_project = next((item for item in discovery_repository.accepted_projects if item.slug == slug), None)
        if (
            discovered is not None
            and discovered_project is not None
            and _is_public_verified_project(discovered_project)
        ):
            return [_public_evidence_item(item) for item in discovered]
        scanned_project = next((item for item in _scan_repository().projects if item.slug == slug), None)
        scanned = _scan_repository().project_evidence.get(slug)
        if (
            scanned is not None
            and scanned_project is not None
            and _is_public_verified_project(scanned_project)
        ):
            return scanned
        if slug not in _public_verified_project_slugs():
            return None
        try:
            return seed_evidence_for(slug)
        except KeyError:
            return None

    def list_scores(self, slug: str) -> list[ScoreComponent] | None:
        if self.reader is not None:
            return self.reader.list_scores(slug)
        scanned_project = next((item for item in _scan_repository().projects if item.slug == slug), None)
        scanned = _scan_repository().project_scores.get(slug)
        if (
            scanned is not None
            and scanned_project is not None
            and _is_public_verified_project(scanned_project)
        ):
            return [ScoreComponent(**item) for item in scanned]
        discovered_project = next((item for item in discovery_repository.accepted_projects if item.slug == slug), None)
        if discovered_project is not None and _is_public_verified_project(discovered_project):
            return _score_components_for_public_project(discovered_project)
        if slug not in _public_verified_project_slugs():
            return None
        try:
            return seed_scores_for(slug)
        except KeyError:
            return None

    def list_opportunities(
        self,
        *,
        opportunity_type: str | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> tuple[list[OpportunityCard], int]:
        if self.reader is not None:
            return self.reader.list_opportunities(
                opportunity_type=opportunity_type,
                page=page,
                page_size=page_size,
            )
        verified_project_slugs = _public_verified_project_slugs()
        opportunities = [
            item
            for item in [
                *getattr(discovery_repository, "opportunities", []),
                *_scan_repository().opportunities,
                *seed_opportunities(),
            ]
            if _is_public_trackable_opportunity(item) and item.project_slug in verified_project_slugs
        ]
        if opportunity_type:
            opportunities = [item for item in opportunities if item.opportunity_type == opportunity_type]
        opportunities = _dedupe_opportunities(opportunities)
        total = len(opportunities)
        start = (page - 1) * page_size
        end = start + page_size
        return opportunities[start:end], total

    def list_roi_records(self, *, page: int = 1, page_size: int = 20) -> tuple[list[RoiRecord], int]:
        records = seed_roi_records()
        total = len(records)
        start = (page - 1) * page_size
        end = start + page_size
        return records[start:end], total

    def list_candidates(
        self,
        *,
        status: str | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> tuple[list[ProjectCandidateSummary], int]:
        if self.reader is not None:
            return self.reader.list_candidates(status=status, page=page, page_size=page_size)
        candidates = list(getattr(discovery_repository, "raw_candidates", []))
        if status:
            candidates = [item for item in candidates if item.decision_status == status]
        candidates.sort(key=lambda item: (item.updated_at, item.candidate_id), reverse=True)
        total = len(candidates)
        start = (page - 1) * page_size
        end = start + page_size
        return candidates[start:end], total

    def count_candidate_statuses(self) -> dict[str, int]:
        if self.reader is not None:
            return self.reader.count_candidate_statuses()
        counts: dict[str, int] = {}
        for candidate in getattr(discovery_repository, "raw_candidates", []):
            counts[candidate.decision_status] = counts.get(candidate.decision_status, 0) + 1
        return counts

    def request_candidate_codex_review(self, candidate_id: int) -> ProjectCandidateSummary | None:
        if self.reader is not None and hasattr(self.reader, "request_candidate_codex_review"):
            return self.reader.request_candidate_codex_review(candidate_id)  # type: ignore[attr-defined]
        for candidate in getattr(discovery_repository, "raw_candidates", []):
            if candidate.candidate_id == candidate_id:
                return candidate.model_copy(update={
                    "decision_status": "pending_ai_review",
                    "reason": "已交给 Codex 处理队列，等待本地 AI/智能体读取证据并给出入库、关联或拒绝结论。",
                    "updated_at": datetime.now(UTC),
                })
        return None

    def request_candidate_manual_review(self, candidate_id: int) -> ProjectCandidateSummary | None:
        return self.request_candidate_codex_review(candidate_id)


project_service = ProjectService()


def _dedupe_projects_by_slug(projects: list[ProjectSummary]) -> list[ProjectSummary]:
    by_slug: dict[str, ProjectSummary] = {}
    for project in projects:
        if project.slug not in by_slug:
            by_slug[project.slug] = project
    return list(by_slug.values())


def _is_public_trackable_opportunity(item: OpportunityCard) -> bool:
    if item.status in NON_PUBLIC_OPPORTUNITY_STATUSES:
        return False
    if item.tracking_decision in NON_PUBLIC_TRACKING_DECISIONS:
        return False
    return True


def _dedupe_opportunities(opportunities: list[OpportunityCard]) -> list[OpportunityCard]:
    deduped: dict[tuple[str, str], OpportunityCard] = {}
    for item in opportunities:
        key = (
            item.project_slug.strip().lower(),
            item.opportunity_type.strip().lower(),
        )
        existing = deduped.get(key)
        if existing is not None and existing.priority >= item.priority:
            continue
        deduped[key] = item
    return list(deduped.values())


def _public_project_sql_filters():
    return [
        ProjectModel.verification_status == "verified",
        ProjectModel.deleted_at.is_(None),
        or_(ProjectModel.tracking_decision.is_(None), ProjectModel.tracking_decision.not_in(NON_PUBLIC_TRACKING_DECISIONS)),
    ]


def _public_opportunity_project_ids_query():
    return (
        select(OpportunityModel.project_id)
        .join(ProjectModel, ProjectModel.id == OpportunityModel.project_id)
        .where(
            OpportunityModel.deleted_at.is_(None),
            OpportunityModel.status.not_in(NON_PUBLIC_OPPORTUNITY_STATUSES),
            or_(ProjectModel.tracking_decision.is_(None), ProjectModel.tracking_decision.not_in(NON_PUBLIC_TRACKING_DECISIONS)),
        )
    )


def _is_public_verified_project(project: ProjectSummary) -> bool:
    return (
        project.verification_status == "verified"
        and project.verified_at is not None
        and project.tracking_decision not in NON_PUBLIC_TRACKING_DECISIONS
    )


def _public_opportunity_slugs() -> set[str]:
    return {
        item.project_slug
        for item in [
            *getattr(discovery_repository, "opportunities", []),
            *_scan_repository().opportunities,
            *seed_opportunities(),
        ]
        if _is_public_trackable_opportunity(item)
    }


def _public_verified_project_slugs() -> set[str]:
    return {
        project.slug
        for project in [*discovery_repository.accepted_projects, *_scan_repository().projects, *seed_project_summaries()]
        if _is_public_verified_project(project)
    }


def _scanned_project_detail(slug: str) -> ProjectDetail | None:
    repository = _scan_repository()
    project = next((item for item in repository.projects if item.slug == slug), None)
    if project is None or not _is_public_verified_project(project):
        return None
    return ProjectDetail(
        **project.model_dump(),
        summary=f"{project.canonical_name} manual scan result.",
        website_url=None,
        x_handle=None,
        opportunities=[item for item in repository.opportunities if item.project_slug == slug],
        evidence=repository.project_evidence.get(slug, []),
        score_components=[ScoreComponent(**item) for item in repository.project_scores.get(slug, [])],
    )


def _discovered_project_detail(slug: str) -> ProjectDetail | None:
    project = next((item for item in discovery_repository.accepted_projects if item.slug == slug), None)
    if project is None or not _is_public_verified_project(project):
        return None
    return ProjectDetail(
        **_public_project_summary(project).model_dump(),
        summary=f"{project.canonical_name} 已由自动化任务发现，并经 AI 核实后进入公开项目库。",
        website_url=_public_display_url(project.source_url),
        x_handle=None,
        opportunities=[item for item in discovery_repository.opportunities if item.project_slug == slug and _is_public_trackable_opportunity(item)],
        evidence=[_public_evidence_item(item) for item in discovery_repository.project_evidence.get(slug, [])],
        score_components=_score_components_for_public_project(project),
    )


def _score_components_for_public_project(project: ProjectSummary, lifecycle_stage: str | None = None) -> list[ScoreComponent]:
    if not _is_public_verified_project(project):
        return []
    score = float(project.current_score or 0)
    confidence = _clamp((float(project.confidence) if project.confidence is not None else 0.8), 0, 1)
    risk_penalty = {"low": -4, "medium": 8, "high": 18}.get((project.risk_level or "").lower(), 12)
    lifecycle = lifecycle_stage or project.category or "unknown"
    lifecycle_score = 88 if lifecycle == "mainnet" else 76
    return [
        ScoreComponent(
            dimension="profile_evidence_completeness",
            score=_clamp(score + 8, 0, 100),
            weight=0.35,
            rationale="基于已核验证据链完整度的画像质量评分，不代表收益预期。",
            confidence=confidence,
        ),
        ScoreComponent(
            dimension="lifecycle_verification",
            score=_clamp(lifecycle_score, 0, 100),
            weight=0.25,
            rationale=f"生命周期阶段已核验为 {lifecycle}，仅用于判断当前项目阶段。",
            confidence=confidence,
        ),
        ScoreComponent(
            dimension="risk_transparency",
            score=_clamp(score - risk_penalty, 0, 100),
            weight=0.25,
            rationale=f"按已核验风险等级 {project.risk_level} 评价风险披露充分性，不推断投资收益。",
            confidence=confidence,
        ),
        ScoreComponent(
            dimension="tracking_confidence",
            score=_clamp(score, 0, 100),
            weight=0.15,
            rationale="沿用 AI/智能体核验后的当前项目画像评分，未补充未验证机会或收益假设。",
            confidence=confidence,
        ),
    ]


def _clamp(value: float, minimum: float, maximum: float) -> float:
    return max(minimum, min(maximum, value))


def _public_project_summary(project: ProjectSummary) -> ProjectSummary:
    return project.model_copy(update={"source_url": _public_display_url(project.source_url)})


def _public_evidence_item(item: EvidenceItem) -> EvidenceItem:
    return item.model_copy(update={"source_url": _public_display_url(item.source_url)})


def _public_display_url(value: str | None) -> str | None:
    if not value:
        return value
    try:
        parsed = urlsplit(value)
    except ValueError:
        return value
    if parsed.hostname and parsed.hostname.endswith("forum.casper.network") and parsed.path.endswith(".json"):
        return urlunsplit((parsed.scheme, parsed.netloc, parsed.path.removesuffix(".json"), parsed.query, parsed.fragment))
    return value
