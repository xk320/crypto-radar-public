import hashlib
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, Protocol

from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.connectors.web_source import DeterministicWebSourceConnector
from app.models import (
    Analysis,
    EvidenceItem as EvidenceItemModel,
    Opportunity,
    Project,
    ScanObservation,
    ScanRun,
    Score,
    ScoreComponent,
)
from app.schemas.opportunity import OpportunityCard
from app.schemas.project import EvidenceItem, ProjectSummary
from app.services.analysis_service import stable_hash
from app.services.llm_adapter import LLMAdapter
from app.services.scoring_service import ScoreResult, ScoringService


class ScanRequest(BaseModel):
    query_text: str = Field(min_length=1, max_length=255)
    entry_url: str | None = None
    sources: list[str] = Field(default_factory=lambda: ["website"])
    scan_type: str = "manual"

    @field_validator("query_text")
    @classmethod
    def normalize_query_text(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("query_text must not be blank")
        return normalized

    @field_validator("scan_type")
    @classmethod
    def normalize_scan_type(cls, value: str) -> str:
        normalized = value.strip() or "manual"
        return normalized

    @field_validator("sources")
    @classmethod
    def normalize_sources(cls, value: list[str]) -> list[str]:
        normalized = [item.strip().lower() for item in value if item.strip()]
        return normalized or ["website"]


class ScanResponse(BaseModel):
    scan_run_id: int
    status: str


class ScanRunRecord(BaseModel):
    id: int
    idempotency_key: str
    query_text: str
    entry_url: str | None
    scan_type: str
    status: str
    created_at: datetime


class ObservationRecord(BaseModel):
    scan_run_id: int
    source_type: str
    url: str | None
    title: str
    content_text: str
    content_hash: str


class InMemoryScanRepository:
    def __init__(self) -> None:
        self.clear()

    def clear(self) -> None:
        self.scan_runs: list[ScanRunRecord] = []
        self.scan_observations: list[ObservationRecord] = []
        self.evidence_items: list[EvidenceItem] = []
        self.analyses: list[dict[str, Any]] = []
        self.scores: list[dict[str, Any]] = []
        self.score_components: list[dict[str, Any]] = []
        self.opportunities: list[OpportunityCard] = []
        self.projects: list[ProjectSummary] = []
        self.project_evidence: dict[str, list[EvidenceItem]] = {}
        self.project_scores: dict[str, list[dict[str, Any]]] = {}

    def find_scan_run(self, idempotency_key: str) -> ScanRunRecord | None:
        for scan_run in self.scan_runs:
            if scan_run.idempotency_key == idempotency_key:
                return scan_run
        return None

    def create_scan_run(self, request: ScanRequest, idempotency_key: str) -> ScanRunRecord:
        scan_run = ScanRunRecord(
            id=len(self.scan_runs) + 1,
            idempotency_key=idempotency_key,
            query_text=request.query_text,
            entry_url=request.entry_url,
            scan_type=request.scan_type,
            status="running",
            created_at=datetime.now(UTC),
        )
        self.scan_runs.append(scan_run)
        return scan_run

    def create_scan_run_with_id(self, request: ScanRequest, idempotency_key: str, scan_run_id: int) -> ScanRunRecord:
        scan_run = ScanRunRecord(
            id=scan_run_id,
            idempotency_key=idempotency_key,
            query_text=request.query_text,
            entry_url=request.entry_url,
            scan_type=request.scan_type,
            status="running",
            created_at=datetime.now(UTC),
        )
        self.scan_runs.append(scan_run)
        return scan_run

    def persist_pipeline(
        self,
        *,
        scan_run: ScanRunRecord,
        observations: list[ObservationRecord],
        evidence: list[EvidenceItem],
        analysis: Any,
        score: ScoreResult,
        project: ProjectSummary,
        opportunities: list[OpportunityCard],
    ) -> None:
        self.scan_observations.extend(observations)
        self.evidence_items.extend(evidence)
        self.analyses.append(analysis.model_dump())
        self.scores.append(score.model_dump(exclude={"score_components"}))
        self.score_components.extend(item.model_dump() for item in score.score_components)
        self.projects = [item for item in self.projects if item.slug != project.slug]
        self.projects.append(project)
        self.project_evidence[project.slug] = evidence
        self.project_scores[project.slug] = [item.model_dump() for item in score.score_components]
        self.opportunities = [item for item in self.opportunities if item.project_slug != project.slug]
        self.opportunities.extend(opportunities)

    def complete_scan_run(self, scan_run: ScanRunRecord) -> None:
        scan_run.status = "completed"

    def fail_scan_run(self, scan_run: ScanRunRecord) -> None:
        scan_run.status = "failed"


class ScanRepository(Protocol):
    def find_scan_run(self, idempotency_key: str) -> ScanRunRecord | None:
        ...

    def create_scan_run(self, request: ScanRequest, idempotency_key: str) -> ScanRunRecord:
        ...

    def persist_pipeline(
        self,
        *,
        scan_run: ScanRunRecord,
        observations: list[ObservationRecord],
        evidence: list[EvidenceItem],
        analysis: Any,
        score: ScoreResult,
        project: ProjectSummary,
        opportunities: list[OpportunityCard],
    ) -> None:
        ...

    def complete_scan_run(self, scan_run: ScanRunRecord) -> None:
        ...

    def fail_scan_run(self, scan_run: ScanRunRecord) -> None:
        ...


class SqlAlchemyScanRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def find_scan_run(self, idempotency_key: str) -> ScanRunRecord | None:
        model = self.session.scalar(select(ScanRun).where(ScanRun.idempotency_key == idempotency_key))
        if model is None:
            return None
        return _scan_run_record_from_model(model)

    def create_scan_run(self, request: ScanRequest, idempotency_key: str) -> ScanRunRecord:
        model = ScanRun(
            idempotency_key=idempotency_key,
            scan_type=request.scan_type,
            trigger_type="manual",
            query_text=request.query_text,
            entry_url=request.entry_url,
            status="running",
        )
        self.session.add(model)
        self.session.flush()
        self.session.commit()
        return _scan_run_record_from_model(model)

    def persist_pipeline(
        self,
        *,
        scan_run: ScanRunRecord,
        observations: list[ObservationRecord],
        evidence: list[EvidenceItem],
        analysis: Any,
        score: ScoreResult,
        project: ProjectSummary,
        opportunities: list[OpportunityCard],
    ) -> None:
        project_model = self.session.scalar(select(Project).where(Project.slug == project.slug))
        if project_model is None:
            project_model = Project(
                slug=project.slug,
                canonical_name=project.canonical_name,
                category=project.category,
                current_score=Decimal(str(project.current_score or 0)),
                risk_level=project.risk_level,
                confidence=Decimal(str(project.confidence or 0)),
                last_analyzed_at=_naive_utc(project.last_analyzed_at),
            )
            self.session.add(project_model)
            self.session.flush()

        scan_run_model = self.session.get(ScanRun, scan_run.id)
        if scan_run_model is not None:
            scan_run_model.project_id = project_model.id

        observation_models: list[ScanObservation] = []
        for observation in observations:
            observation_model = ScanObservation(
                scan_run_id=scan_run.id,
                observation_scope="project",
                project_id=project_model.id,
                url=observation.url or "",
                title=observation.title,
                content_text=observation.content_text,
                content_hash=observation.content_hash,
                status="captured",
                extraction_method=observation.source_type,
                payload={"source_type": observation.source_type},
            )
            self.session.add(observation_model)
            observation_models.append(observation_model)
        self.session.flush()

        for index, item in enumerate(evidence):
            observation_id = observation_models[min(index, len(observation_models) - 1)].id if observation_models else None
            self.session.add(
                EvidenceItemModel(
                    project_id=project_model.id,
                    scan_observation_id=observation_id,
                    evidence_type=item.evidence_type,
                    claim_type=item.claim_type,
                    quote_text=item.quote_text,
                    claim=item.quote_text,
                    source_url=item.source_url,
                    credibility_score=Decimal(str(item.credibility_score or 0)),
                    captured_at=_naive_utc(item.captured_at),
                )
            )

        analysis_model = Analysis(
            project_id=project_model.id,
            scan_run_id=scan_run.id,
            analysis_type="opportunity_detection",
            analyzer_version=analysis.prompt_version,
            model_provider=analysis.model_provider,
            model_name=analysis.model_name,
            prompt_version=analysis.prompt_version,
            schema_version=analysis.schema_version,
            input_hash=analysis.input_hash,
            output_hash=analysis.output_hash,
            output_schema_version=analysis.schema_version,
            evidence_ids_json={"count": len(evidence)},
            status="complete",
            confidence=Decimal(str(analysis.confidence)),
            summary=analysis.summary,
            result_json=analysis.model_dump(mode="json"),
            review_status=analysis.review_status,
        )
        self.session.add(analysis_model)
        self.session.flush()

        score_model = Score(
            project_id=project_model.id,
            scan_run_id=scan_run.id,
            analysis_id=analysis_model.id,
            total_score=Decimal(str(score.total_score)),
            score_model_version="deterministic-v1",
            recommendation=score.recommendation,
            rationale=score.rationale,
            confidence=Decimal(str(analysis.confidence)),
        )
        self.session.add(score_model)
        self.session.flush()

        for component in score.score_components:
            self.session.add(
                ScoreComponent(
                    score_id=score_model.id,
                    dimension=component.dimension,
                    score=Decimal(str(component.score)),
                    weight=Decimal(str(component.weight)),
                    rationale=component.rationale,
                    confidence=Decimal(str(component.confidence or analysis.confidence)),
                )
            )

        for opportunity in opportunities:
            self.session.add(
                Opportunity(
                    project_id=project_model.id,
                    scan_run_id=scan_run.id,
                    analysis_id=analysis_model.id,
                    score_id=score_model.id,
                    fingerprint=hashlib.sha256(f"{scan_run.id}:{opportunity.title}".encode("utf-8")).hexdigest(),
                    opportunity_type=opportunity.opportunity_type,
                    title=opportunity.title,
                    recommended_action=opportunity.recommended_action,
                    expected_cost_amount=Decimal(str(opportunity.expected_cost_amount or 0)),
                    expected_reward_text=opportunity.expected_reward_text,
                    risk_level=opportunity.risk_level,
                    confidence=Decimal(str(opportunity.confidence or 0)),
                    priority=opportunity.priority,
                    status=opportunity.status,
                )
            )

        self.session.commit()

    def complete_scan_run(self, scan_run: ScanRunRecord) -> None:
        self._update_scan_status(scan_run.id, "completed")
        scan_run.status = "completed"

    def fail_scan_run(self, scan_run: ScanRunRecord) -> None:
        self._update_scan_status(scan_run.id, "failed")
        scan_run.status = "failed"

    def _update_scan_status(self, scan_run_id: int, status: str) -> None:
        model = self.session.get(ScanRun, scan_run_id)
        if model is not None:
            model.status = status
            model.finished_at = _naive_utc(datetime.now(UTC))
            self.session.commit()


class CompositeScanRepository:
    def __init__(self, primary: ScanRepository, mirror: ScanRepository) -> None:
        self.primary = primary
        self.mirror = mirror

    def find_scan_run(self, idempotency_key: str) -> ScanRunRecord | None:
        return self.primary.find_scan_run(idempotency_key)

    def create_scan_run(self, request: ScanRequest, idempotency_key: str) -> ScanRunRecord:
        scan_run = self.primary.create_scan_run(request, idempotency_key)
        self.mirror.create_scan_run_with_id(request, idempotency_key, scan_run.id)  # type: ignore[attr-defined]
        return scan_run

    def persist_pipeline(self, **kwargs: Any) -> None:
        self.primary.persist_pipeline(**kwargs)
        self.mirror.persist_pipeline(**kwargs)

    def complete_scan_run(self, scan_run: ScanRunRecord) -> None:
        self.primary.complete_scan_run(scan_run)
        self.mirror.complete_scan_run(scan_run)

    def fail_scan_run(self, scan_run: ScanRunRecord) -> None:
        self.primary.fail_scan_run(scan_run)
        self.mirror.fail_scan_run(scan_run)


scan_repository = InMemoryScanRepository()


def build_idempotency_key(*, query_text: str, entry_url: str | None, scan_type: str) -> str:
    return stable_hash(
        {
            "query_text": query_text,
            "entry_url": entry_url or "",
            "scan_type": scan_type,
        }
    )


class ScanService:
    def __init__(
        self,
        *,
        repository: ScanRepository | None = None,
        llm_adapter: LLMAdapter | None = None,
        scoring_service: ScoringService | None = None,
    ) -> None:
        self.repository = repository or scan_repository
        self.llm_adapter = llm_adapter or LLMAdapter()
        self.scoring_service = scoring_service or ScoringService()

    def run_manual_scan(self, request: ScanRequest) -> ScanResponse:
        idempotency_key = build_idempotency_key(
            query_text=request.query_text,
            entry_url=request.entry_url,
            scan_type=request.scan_type,
        )
        existing = self.repository.find_scan_run(idempotency_key)
        if existing is not None:
            return ScanResponse(scan_run_id=existing.id, status=existing.status)

        scan_run = self.repository.create_scan_run(request, idempotency_key)
        try:
            observations = self._collect_observations(request=request, scan_run_id=scan_run.id)
            evidence = self._extract_evidence(observations)
            analysis = self.llm_adapter.analyze([item.model_dump() for item in evidence])
            score = self.scoring_service.score(analysis)
            project = self._build_project_summary(request=request, evidence_count=len(evidence), score=score.total_score)
            opportunities = self._build_opportunities(
                request=request, analysis_opportunities=analysis.opportunities, score=score.total_score
            )
            self.repository.persist_pipeline(
                scan_run=scan_run,
                observations=observations,
                evidence=evidence,
                analysis=analysis,
                score=score,
                project=project,
                opportunities=opportunities,
            )
            self.repository.complete_scan_run(scan_run)
        except Exception:
            self.repository.fail_scan_run(scan_run)
            raise

        return ScanResponse(scan_run_id=scan_run.id, status=scan_run.status)

    def _collect_observations(self, *, request: ScanRequest, scan_run_id: int) -> list[ObservationRecord]:
        observations: list[ObservationRecord] = []
        for source in request.sources or ["website"]:
            connector = DeterministicWebSourceConnector(source_type=source)
            for item in connector.collect(query_text=request.query_text, entry_url=request.entry_url):
                content_hash = hashlib.sha256(item.content_text.encode("utf-8")).hexdigest()
                observations.append(
                    ObservationRecord(
                        scan_run_id=scan_run_id,
                        source_type=item.source_type,
                        url=item.url,
                        title=item.title,
                        content_text=item.content_text,
                        content_hash=content_hash,
                    )
                )
        return observations

    def _extract_evidence(self, observations: list[ObservationRecord]) -> list[EvidenceItem]:
        captured_at = datetime.now(UTC)
        return [
            EvidenceItem(
                evidence_type=observation.source_type,
                claim_type="testnet",
                quote_text=observation.content_text,
                source_url=observation.url,
                captured_at=captured_at,
                credibility_score=0.65,
                is_seed=False,
            )
            for observation in observations
        ]

    def _build_project_summary(self, *, request: ScanRequest, evidence_count: int, score: float) -> ProjectSummary:
        return ProjectSummary(
            slug=_slugify(request.query_text),
            canonical_name=request.query_text.strip(),
            primary_chain=None,
            category="manual_scan",
            current_score=round(score, 2),
            risk_level="medium",
            confidence=0.65,
            evidence_count=evidence_count,
            last_analyzed_at=datetime.now(UTC),
            recommendation="watch",
            is_seed=False,
        )

    def _build_opportunities(self, *, request: ScanRequest, analysis_opportunities: list[Any], score: float) -> list[OpportunityCard]:
        return [
            OpportunityCard(
                project_slug=_slugify(request.query_text),
                project_name=request.query_text.strip(),
                opportunity_type=item.opportunity_type,
                title=item.title,
                priority=int(min(100, max(0, round(score)))),
                risk_level="medium",
                confidence=0.65,
                deadline_at=None,
                expected_cost_amount=0.0,
                expected_reward_text="Unconfirmed manual scan opportunity",
                recommended_action=item.recommended_action,
                status=getattr(item, "status", "discovered"),
                tracking_decision=getattr(item, "tracking_decision", "track"),
                lifecycle_stage=getattr(item, "lifecycle_stage", None),
                stop_reason=getattr(item, "stop_reason", None),
                is_seed=False,
            )
            for item in analysis_opportunities
        ]


def _slugify(value: str) -> str:
    slug = "".join(character.lower() if character.isascii() and character.isalnum() else "-" for character in value.strip())
    while "--" in slug:
        slug = slug.replace("--", "-")
    slug = slug.strip("-")
    if not slug:
        slug = f"scan-{hashlib.sha256(value.encode('utf-8')).hexdigest()[:12]}"
    if len(slug) > 191:
        suffix = hashlib.sha256(value.encode("utf-8")).hexdigest()[:12]
        slug = f"{slug[:178]}-{suffix}"
    return slug


def _scan_run_record_from_model(model: ScanRun) -> ScanRunRecord:
    return ScanRunRecord(
        id=model.id,
        idempotency_key=model.idempotency_key,
        query_text=model.query_text or "",
        entry_url=model.entry_url,
        scan_type=model.scan_type,
        status=model.status,
        created_at=model.created_at.replace(tzinfo=UTC) if model.created_at else datetime.now(UTC),
    )


def _naive_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value
    return value.astimezone(UTC).replace(tzinfo=None)


scan_service = ScanService(repository=scan_repository)
