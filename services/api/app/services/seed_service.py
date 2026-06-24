from datetime import UTC, datetime

from pydantic import BaseModel

from app.schemas.opportunity import OpportunityCard, RoiRecord
from app.schemas.project import EvidenceItem, ProjectDetail, ProjectSummary, ScoreComponent


SEED_ANALYZED_AT = datetime(2026, 6, 22, 9, 0, tzinfo=UTC)


class ScanRunProjectSnapshot(BaseModel):
    scan_run_id: str
    project: ProjectSummary
    evidence: list[EvidenceItem]


def build_scanned_project_summary(slug: str, canonical_name: str) -> ProjectSummary:
    return ProjectSummary(
        slug=slug,
        canonical_name=canonical_name,
        primary_chain=None,
        category=None,
        current_score=None,
        risk_level=None,
        confidence=None,
        evidence_count=0,
        last_analyzed_at=None,
        recommendation=None,
        is_seed=False,
    )


def build_scan_run_project_snapshot(
    *,
    scan_run_id: str,
    slug: str,
    canonical_name: str,
    evidence_quote: str,
) -> ScanRunProjectSnapshot:
    return ScanRunProjectSnapshot(
        scan_run_id=scan_run_id,
        project=build_scanned_project_summary(slug=slug, canonical_name=canonical_name),
        evidence=[
            EvidenceItem(
                evidence_type="page",
                claim_type="other",
                quote_text=evidence_quote,
                source_url=None,
                captured_at=datetime.now(UTC),
                credibility_score=None,
                is_seed=False,
            )
        ],
    )


def merge_seed_detail_with_scan_snapshot(seed_detail: ProjectDetail | None, scan_snapshot: ScanRunProjectSnapshot) -> ProjectDetail:
    if seed_detail is None:
        raise ValueError("verified seed detail is required before merging scan evidence")
    merged_data = seed_detail.model_dump()
    merged_data.update(
        slug=scan_snapshot.project.slug,
        canonical_name=scan_snapshot.project.canonical_name,
        is_seed=False,
        evidence=[*scan_snapshot.evidence, *seed_detail.evidence],
    )
    return ProjectDetail(**merged_data)


def seed_project_summaries() -> list[ProjectSummary]:
    return []


def seed_evidence_for(slug: str) -> list[EvidenceItem]:
    _summary_by_slug(slug)
    return []


def seed_scores_for(slug: str) -> list[ScoreComponent]:
    _summary_by_slug(slug)
    return []


def seed_opportunities() -> list[OpportunityCard]:
    return []


def seed_roi_records() -> list[RoiRecord]:
    return []


def seed_project_detail(slug: str) -> ProjectDetail:
    summary = _summary_by_slug(slug)
    opportunities = [item for item in seed_opportunities() if item.project_slug == slug]
    return ProjectDetail(
        **summary.model_dump(),
        summary=f"{summary.canonical_name} seed profile for public radar fallback.",
        website_url=f"https://example.invalid/{slug}",
        x_handle=summary.slug.replace("-", ""),
        opportunities=opportunities,
        evidence=seed_evidence_for(slug),
        score_components=seed_scores_for(slug),
    )


def _summary_by_slug(slug: str) -> ProjectSummary:
    for project in seed_project_summaries():
        if project.slug == slug:
            return project
    raise KeyError(slug)
