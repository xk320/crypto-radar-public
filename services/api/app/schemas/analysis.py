from pydantic import BaseModel, Field


PROMPT_VERSION = "analysis-prompt-v1"
SCHEMA_VERSION = "analysis-schema-v1"


class Citation(BaseModel):
    evidence_id: str
    source_url: str | None = None
    quote_text: str


class AnalysisOpportunity(BaseModel):
    opportunity_type: str
    title: str
    recommended_action: str
    citations: list[str] = Field(default_factory=list)
    status: str = "discovered"
    tracking_decision: str = "track"
    lifecycle_stage: str | None = None
    stop_reason: str | None = None


class AnalysisRisk(BaseModel):
    risk_type: str
    severity: str
    description: str
    citations: list[str] = Field(default_factory=list)


class AnalysisResult(BaseModel):
    summary: str
    opportunities: list[AnalysisOpportunity]
    risks: list[AnalysisRisk]
    citations: list[Citation]
    confidence: float = Field(ge=0, le=1)
    input_hash: str
    output_hash: str
    model_provider: str = "deterministic"
    model_name: str = "local-rules"
    prompt_version: str = PROMPT_VERSION
    schema_version: str = SCHEMA_VERSION
    review_status: str = "ai_only"
    fallback_used: bool = False
    fallback_reason: str | None = None
    provider_error: str | None = None
