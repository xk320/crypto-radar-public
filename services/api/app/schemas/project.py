from datetime import datetime

from pydantic import BaseModel, Field


class ProjectSummary(BaseModel):
    project_id: int | None = None
    candidate_id: int | None = None
    analysis_id: int | None = None
    slug: str
    canonical_name: str
    primary_chain: str | None = None
    category: str | None = None
    current_score: float | None = None
    risk_level: str | None = None
    confidence: float | None = None
    evidence_count: int = 0
    last_analyzed_at: datetime | None = None
    recommendation: str | None = None
    is_seed: bool = False
    verification_status: str = "unverified"
    freshness_status: str = "unknown"
    verified_at: datetime | None = None
    verification_method: str | None = None
    tracking_decision: str | None = None
    verification_run_id: str | None = None
    source_url: str | None = None


class EvidenceItem(BaseModel):
    evidence_type: str
    claim_type: str
    quote_text: str
    claim: str | None = None
    source_url: str | None = None
    captured_at: datetime
    credibility_score: float | None = None
    is_seed: bool = False


class ScoreComponent(BaseModel):
    dimension: str
    score: float = Field(ge=0, le=100)
    weight: float = Field(ge=0, le=1)
    rationale: str
    confidence: float | None = Field(default=None, ge=0, le=1)


class ProjectDetail(ProjectSummary):
    summary: str
    website_url: str | None = None
    x_handle: str | None = None
    opportunities: list["OpportunityCard"] = Field(default_factory=list)
    evidence: list[EvidenceItem] = Field(default_factory=list)
    score_components: list[ScoreComponent] = Field(default_factory=list)


class ProjectListResponse(BaseModel):
    items: list[ProjectSummary]
    page: int
    page_size: int
    total: int


class ProjectCandidateSummary(BaseModel):
    candidate_id: int
    raw_name: str
    normalized_name: str | None = None
    candidate_url: str | None = None
    platform: str | None = None
    confidence: float | None = None
    decision_status: str
    reason: str | None = None
    run_id: str | None = None
    discovered_at: datetime
    updated_at: datetime


class ProjectCandidateListResponse(BaseModel):
    items: list[ProjectCandidateSummary]
    page: int
    page_size: int
    total: int
    status_counts: dict[str, int] = Field(default_factory=dict)


class CandidateCodexReviewResponse(BaseModel):
    ok: bool
    candidate: ProjectCandidateSummary
    message: str


CandidateManualReviewResponse = CandidateCodexReviewResponse


class EvidenceListResponse(BaseModel):
    items: list[EvidenceItem]
    total: int


class ScoreListResponse(BaseModel):
    items: list[ScoreComponent]
    total: int


from app.schemas.opportunity import OpportunityCard  # noqa: E402

ProjectDetail.model_rebuild()
