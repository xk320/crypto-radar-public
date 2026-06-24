import secrets

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.services.discovery_scheduler import DiscoveryScheduler, DiscoverySchedulerStatus
from app.services.discovery_service import (
    AiProjectVerifier,
    CandidateReviewResult,
    CandidateReviewWriteResult,
    CandidateProject,
    DiscoveryEvidence,
    DiscoveryRunResult,
    DiscoveryService,
    EvidenceBasedAiVerifier,
    EvidenceSourceCheck,
    EvidenceSourceVerifier,
    RawDiscoveryCandidate,
    RawDiscoveryIngestResult,
    PendingRawCandidateListResult,
    SqlAlchemyDiscoveryRepository,
    UrlContentEvidenceSourceVerifier,
    discovery_service,
)
from app.services.runtime import discovery_scheduler


router = APIRouter(prefix="/api/discovery", tags=["discovery"])


class CandidateIngestRequest(BaseModel):
    candidates: list[CandidateProject] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def require_local_ai_verification_contract(self) -> "CandidateIngestRequest":
        for candidate in self.candidates:
            if not candidate.run_id:
                raise ValueError("候选项目缺少 run_id，拒绝入库。")
            if not candidate.idempotency_key:
                raise ValueError("候选项目缺少 idempotency_key，拒绝入库。")
            if candidate.verification_method != "local_agent_cross_source_review":
                raise ValueError("候选项目必须使用 local_agent_cross_source_review 核验方式。")
            if not candidate.verification_audit:
                raise ValueError("候选项目缺少本地 AI/智能体核验审计，拒绝入库。")
            if not candidate.evidence:
                raise ValueError("候选项目缺少证据，拒绝入库。")
        return self


class RawCandidateIngestRequest(BaseModel):
    candidates: list[RawDiscoveryCandidate] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def require_raw_candidate_identity(self) -> "RawCandidateIngestRequest":
        for candidate in self.candidates:
            if not candidate.name.strip():
                raise ValueError("原始候选缺少 name，拒绝入库。")
            if not candidate.source.strip():
                raise ValueError("原始候选缺少 source，拒绝入库。")
            if not candidate.run_id:
                raise ValueError("原始候选缺少 run_id，拒绝入库。")
        return self


class CandidateReviewResultsRequest(BaseModel):
    results: list[CandidateReviewResult] = Field(default_factory=list, max_length=200)


class EvidencePreflightRequest(BaseModel):
    evidence: list[DiscoveryEvidence] = Field(default_factory=list, max_length=100)


class EvidencePreflightItem(BaseModel):
    source_url: str | None = None
    supports_fact: str | None = None
    status: str
    reason: str
    content_hash: str | None = None


class EvidencePreflightResponse(BaseModel):
    ok: bool
    checks: list[EvidencePreflightItem]


def get_discovery_service() -> DiscoveryService:
    return discovery_service


def get_discovery_scheduler() -> DiscoveryScheduler:
    return discovery_scheduler


def get_ai_verifier() -> AiProjectVerifier:
    return EvidenceBasedAiVerifier()


def get_evidence_source_verifier() -> EvidenceSourceVerifier:
    return UrlContentEvidenceSourceVerifier()


def require_ingest_token(x_discovery_ingest_token: str | None = Header(default=None)) -> None:
    if not _valid_ingest_token(x_discovery_ingest_token):
        raise HTTPException(status_code=401, detail="missing or invalid discovery ingest token")


@router.post("/run", response_model=DiscoveryRunResult)
def run_discovery(service: DiscoveryService = Depends(get_discovery_service)) -> DiscoveryRunResult:
    raise HTTPException(status_code=403, detail="server-side discovery is disabled in production")


@router.post("/candidates", response_model=DiscoveryRunResult)
def ingest_candidates(
    request: CandidateIngestRequest,
    _: None = Depends(require_ingest_token),
    db: Session = Depends(get_db),
    ai_verifier: AiProjectVerifier = Depends(get_ai_verifier),
) -> DiscoveryRunResult:
    service = DiscoveryService(ai_verifier=ai_verifier, repository=SqlAlchemyDiscoveryRepository(db))
    try:
        result = service.review_candidates(request.candidates)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


@router.post("/raw-candidates", response_model=RawDiscoveryIngestResult)
def ingest_raw_candidates(
    request: RawCandidateIngestRequest,
    _: None = Depends(require_ingest_token),
    db: Session = Depends(get_db),
) -> RawDiscoveryIngestResult:
    repository = SqlAlchemyDiscoveryRepository(db)
    try:
        result = repository.record_raw_candidates(request.candidates)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


@router.get("/pending-candidates", response_model=PendingRawCandidateListResult)
def list_pending_candidates(
    limit: int = 50,
    _: None = Depends(require_ingest_token),
    db: Session = Depends(get_db),
) -> PendingRawCandidateListResult:
    repository = SqlAlchemyDiscoveryRepository(db)
    try:
        result = repository.list_pending_raw_candidates(limit=limit)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


@router.post("/candidate-review-results", response_model=CandidateReviewWriteResult)
def record_candidate_review_results(
    request: CandidateReviewResultsRequest,
    _: None = Depends(require_ingest_token),
    db: Session = Depends(get_db),
) -> CandidateReviewWriteResult:
    service = DiscoveryService(repository=SqlAlchemyDiscoveryRepository(db))
    try:
        result = service.record_candidate_review_results(request.results)
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


@router.post("/evidence/preflight", response_model=EvidencePreflightResponse)
def preflight_evidence(
    request: EvidencePreflightRequest,
    _: None = Depends(require_ingest_token),
    verifier: EvidenceSourceVerifier = Depends(get_evidence_source_verifier),
) -> EvidencePreflightResponse:
    checks: list[EvidencePreflightItem] = []
    for item in request.evidence:
        check: EvidenceSourceCheck = verifier.verify(item)
        checks.append(
            EvidencePreflightItem(
                source_url=item.source_url,
                supports_fact=item.supports_fact,
                status=check.status,
                reason=check.reason,
                content_hash=check.content_hash,
            )
        )
    return EvidencePreflightResponse(ok=all(item.status == "verified" for item in checks), checks=checks)


@router.get("/status", response_model=DiscoverySchedulerStatus)
def discovery_status(scheduler: DiscoveryScheduler = Depends(get_discovery_scheduler)) -> DiscoverySchedulerStatus:
    return scheduler.status()


def _valid_ingest_token(value: str | None) -> bool:
    expected = settings.discovery_ingest_token
    if not expected or not value:
        return False
    return secrets.compare_digest(value, expected)
