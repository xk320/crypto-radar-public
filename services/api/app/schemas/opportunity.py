from datetime import datetime

from pydantic import BaseModel


class OpportunityCard(BaseModel):
    project_slug: str
    project_name: str
    opportunity_type: str
    title: str
    priority: int
    risk_level: str | None = None
    confidence: float | None = None
    deadline_at: datetime | None = None
    expected_cost_amount: float | None = None
    expected_reward_text: str | None = None
    recommended_action: str
    status: str
    tracking_decision: str = "track"
    lifecycle_stage: str | None = None
    stop_reason: str | None = None
    is_seed: bool = False


class OpportunityListResponse(BaseModel):
    items: list[OpportunityCard]
    page: int
    page_size: int
    total: int


class RoiRecord(BaseModel):
    project_slug: str
    project_name: str
    opportunity_title: str
    cost_amount: float
    cost_currency: str
    return_amount: float
    return_currency: str
    realized_status: str
    notes: str | None = None
    period_end: datetime | None = None
    is_seed: bool = False


class RoiListResponse(BaseModel):
    items: list[RoiRecord]
    page: int
    page_size: int
    total: int
