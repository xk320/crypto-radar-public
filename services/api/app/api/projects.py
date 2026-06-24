import secrets
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.schemas.project import (
    CandidateCodexReviewResponse,
    CandidateManualReviewResponse,
    EvidenceListResponse,
    ProjectCandidateListResponse,
    ProjectDetail,
    ProjectListResponse,
    ScoreListResponse,
)
from app.services.project_service import ProjectService, SqlAlchemyProjectReader, project_service


router = APIRouter(prefix="/api/projects", tags=["projects"])

Page = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=100)]


def get_project_service(db: Session = Depends(get_db)) -> ProjectService:
    return ProjectService(reader=SqlAlchemyProjectReader(db))


def require_ingest_token(x_discovery_ingest_token: str | None = Header(default=None)) -> None:
    expected = settings.discovery_ingest_token
    if not expected or not x_discovery_ingest_token or not secrets.compare_digest(expected, x_discovery_ingest_token):
        raise HTTPException(status_code=401, detail="missing or invalid discovery ingest token")


@router.get("", response_model=ProjectListResponse)
def list_projects(
    chain: str | None = None,
    category: str | None = None,
    min_score: float | None = Query(default=None, ge=0, le=100),
    page: Page = 1,
    page_size: PageSize = 20,
    service: ProjectService = Depends(get_project_service),
) -> ProjectListResponse:
    items, total = service.list_projects(
        chain=chain,
        category=category,
        min_score=min_score,
        page=page,
        page_size=page_size,
    )
    return ProjectListResponse(items=items, page=page, page_size=page_size, total=total)


@router.get("/candidates", response_model=ProjectCandidateListResponse)
def list_project_candidates(
    status: str | None = None,
    page: Page = 1,
    page_size: PageSize = 20,
    service: ProjectService = Depends(get_project_service),
) -> ProjectCandidateListResponse:
    items, total = service.list_candidates(status=status, page=page, page_size=page_size)
    return ProjectCandidateListResponse(
        items=items,
        page=page,
        page_size=page_size,
        total=total,
        status_counts=service.count_candidate_statuses(),
    )


def _request_candidate_codex_review(candidate_id: int, db: Session) -> CandidateCodexReviewResponse:
    service = ProjectService(reader=SqlAlchemyProjectReader(db))
    try:
        candidate = service.request_candidate_codex_review(candidate_id)
        if candidate is None:
            raise HTTPException(status_code=404, detail="Candidate not found")
        db.commit()
        return CandidateCodexReviewResponse(
            ok=True,
            candidate=candidate,
            message="已交给 Codex 处理队列，候选仍需通过 AI/证据门禁后才能成为已核验项目。",
        )
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise


@router.post("/candidates/{candidate_id}/codex-review", response_model=CandidateCodexReviewResponse)
def request_candidate_codex_review(
    candidate_id: int,
    _: None = Depends(require_ingest_token),
    db: Session = Depends(get_db),
) -> CandidateCodexReviewResponse:
    return _request_candidate_codex_review(candidate_id, db)


@router.post("/candidates/{candidate_id}/manual-review", response_model=CandidateManualReviewResponse)
def request_candidate_manual_review(
    candidate_id: int,
    _: None = Depends(require_ingest_token),
    db: Session = Depends(get_db),
) -> CandidateManualReviewResponse:
    return _request_candidate_codex_review(candidate_id, db)


@router.get("/{slug}", response_model=ProjectDetail)
def get_project(slug: str, service: ProjectService = Depends(get_project_service)) -> ProjectDetail:
    project = service.get_project(slug)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


@router.get("/{slug}/evidence", response_model=EvidenceListResponse)
def list_project_evidence(slug: str, service: ProjectService = Depends(get_project_service)) -> EvidenceListResponse:
    items = service.list_evidence(slug)
    if items is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return EvidenceListResponse(items=items, total=len(items))


@router.get("/{slug}/scores", response_model=ScoreListResponse)
def list_project_scores(slug: str, service: ProjectService = Depends(get_project_service)) -> ScoreListResponse:
    items = service.list_scores(slug)
    if items is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return ScoreListResponse(items=items, total=len(items))
