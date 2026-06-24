from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import CheckConstraint, ForeignKey, Index, MetaData, UniqueConstraint, text
from sqlalchemy.dialects import mysql
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.schema import conv


metadata = MetaData(
    naming_convention={
        "pk": "pk_%(table_name)s",
        "fk": "fk_%(table_name)s_%(column_0_name)s",
        "ix": "ix_%(table_name)s_%(column_0_name)s",
        "ck": "ck_%(table_name)s_%(constraint_name)s",
        "uq": "uq_%(table_name)s_%(column_0_name)s",
    }
)


class Base(DeclarativeBase):
    metadata = metadata


BigIntPk = mysql.BIGINT(unsigned=True)
UtcDateTime = mysql.DATETIME(fsp=3)
HashChar = mysql.CHAR(64, charset="ascii", collation="ascii_bin")
MoneyAmount = mysql.DECIMAL(28, 10)
ScoreValue = mysql.DECIMAL(5, 2)
WeightValue = mysql.DECIMAL(5, 4)
MysqlTableOptions = {
    "mysql_engine": "InnoDB",
    "mysql_charset": "utf8mb4",
    "mysql_collate": "utf8mb4_0900_ai_ci",
    "mysql_row_format": "DYNAMIC",
}


def pk_column() -> Mapped[int]:
    return mapped_column(BigIntPk, primary_key=True, autoincrement=True)


def created_at_column() -> Mapped[datetime]:
    return mapped_column(UtcDateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


def updated_at_column() -> Mapped[datetime]:
    return mapped_column(
        UtcDateTime,
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)"),
    )


class TimestampMixin:
    created_at: Mapped[datetime] = created_at_column()
    updated_at: Mapped[datetime] = updated_at_column()


class Project(TimestampMixin, Base):
    __tablename__ = "projects"
    __table_args__ = (
        UniqueConstraint("slug", name="uq_projects_slug"),
        Index("ix_projects_status", "status"),
        Index("ix_projects_last_analyzed_at", "last_analyzed_at"),
        Index("ix_projects_verification_status", "verification_status"),
        Index("ix_projects_freshness_status", "freshness_status"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    slug: Mapped[str] = mapped_column(mysql.VARCHAR(191, charset="ascii", collation="ascii_bin"), nullable=False)
    canonical_name: Mapped[str] = mapped_column(mysql.VARCHAR(255), nullable=False)
    summary: Mapped[str | None] = mapped_column(mysql.TEXT())
    website_url: Mapped[str | None] = mapped_column(mysql.TEXT())
    x_handle: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    primary_chain: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    category: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'active'"))
    risk_level: Mapped[str | None] = mapped_column(mysql.VARCHAR(32))
    current_score: Mapped[Decimal | None] = mapped_column(ScoreValue)
    confidence: Mapped[Decimal | None] = mapped_column(ScoreValue)
    verification_status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'unverified'"))
    freshness_status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'unknown'"))
    verified_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    verification_method: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    discovery_source_url: Mapped[str | None] = mapped_column(mysql.TEXT())
    tracking_decision: Mapped[str | None] = mapped_column(mysql.VARCHAR(32))
    verification_run_id: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    verification_audit_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("analyses.id", name="fk_projects_verification_audit_id", use_alter=True),
    )
    first_seen_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    last_analyzed_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    duplicate_of_project_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_projects_duplicate_of"),
    )
    deleted_at: Mapped[datetime | None] = mapped_column(UtcDateTime)


class ProjectCandidate(TimestampMixin, Base):
    __tablename__ = "project_candidates"
    __table_args__ = (
        UniqueConstraint("candidate_fingerprint", name="uq_project_candidates_fingerprint"),
        Index("ix_project_candidates_scan_run_id", "scan_run_id"),
        Index("ix_project_candidates_project_id", "project_id"),
        Index("ix_project_candidates_fingerprint", "candidate_fingerprint"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    scan_run_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("scan_runs.id", name="fk_project_candidates_scan_run_id", use_alter=True),
    )
    project_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_project_candidates_project_id", use_alter=True),
    )
    candidate_fingerprint: Mapped[str] = mapped_column(HashChar, nullable=False)
    raw_name: Mapped[str] = mapped_column(mysql.VARCHAR(255), nullable=False)
    normalized_name: Mapped[str | None] = mapped_column(mysql.VARCHAR(255))
    candidate_url: Mapped[str | None] = mapped_column(mysql.TEXT())
    platform: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    chain_hint: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    token_symbol_hint: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    confidence: Mapped[Decimal | None] = mapped_column(ScoreValue)
    decision_status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'new'"))
    merged_project_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_project_candidates_merged_project_id", use_alter=True),
    )
    reason: Mapped[str | None] = mapped_column(mysql.TEXT())
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column("metadata", mysql.JSON())


class Source(TimestampMixin, Base):
    __tablename__ = "sources"
    __table_args__ = (
        UniqueConstraint("source_fingerprint", name="uq_sources_fingerprint"),
        Index("ix_sources_normalized_url_hash", "normalized_url_hash"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    source_type: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False)
    name: Mapped[str | None] = mapped_column(mysql.VARCHAR(255))
    url: Mapped[str] = mapped_column(mysql.TEXT(), nullable=False)
    normalized_url_hash: Mapped[str | None] = mapped_column(HashChar)
    source_fingerprint: Mapped[str] = mapped_column(HashChar, nullable=False)
    external_id: Mapped[str | None] = mapped_column(mysql.VARCHAR(191, charset="ascii", collation="ascii_bin"))
    trust_level: Mapped[str | None] = mapped_column(mysql.VARCHAR(32))
    status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'active'"))
    title: Mapped[str | None] = mapped_column(mysql.VARCHAR(512))
    deleted_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column("metadata", mysql.JSON())


class ProjectSource(TimestampMixin, Base):
    __tablename__ = "project_sources"
    __table_args__ = (
        UniqueConstraint("project_id", "source_id", name="uq_project_sources_pair"),
        Index("ix_project_sources_source_id", "source_id"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    project_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_project_sources_project_id"),
        nullable=False,
    )
    source_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("sources.id", name="fk_project_sources_source_id"),
        nullable=False,
    )
    relationship_type: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False, server_default=text("'tracked'"))
    source_role: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    handle: Mapped[str | None] = mapped_column(mysql.VARCHAR(191))
    external_id: Mapped[str | None] = mapped_column(mysql.VARCHAR(191, charset="ascii", collation="ascii_bin"))
    is_primary: Mapped[bool] = mapped_column(mysql.BOOLEAN(), nullable=False, server_default=text("0"))
    verified_status: Mapped[str | None] = mapped_column(mysql.VARCHAR(32))
    last_verified_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    deleted_at: Mapped[datetime | None] = mapped_column(UtcDateTime)


class ProjectAsset(TimestampMixin, Base):
    __tablename__ = "project_assets"
    __table_args__ = (
        UniqueConstraint("asset_fingerprint", name="uq_project_assets_fingerprint"),
        Index("ix_project_assets_project_id", "project_id"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    project_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_project_assets_project_id"),
        nullable=False,
    )
    asset_type: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False)
    symbol: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    contract_address: Mapped[str | None] = mapped_column(mysql.VARCHAR(191, charset="ascii", collation="ascii_bin"))
    chain: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    asset_fingerprint: Mapped[str] = mapped_column(HashChar, nullable=False)
    is_primary: Mapped[bool] = mapped_column(mysql.BOOLEAN(), nullable=False, server_default=text("0"))


class ScanRun(TimestampMixin, Base):
    __tablename__ = "scan_runs"
    __table_args__ = (
        UniqueConstraint("idempotency_key", name="uq_scan_runs_idempotency"),
        Index("ix_scan_runs_project_id", "project_id"),
        Index("ix_scan_runs_status_created_at", "status", "created_at"),
        Index("ix_scan_runs_started_at", "started_at"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    project_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_scan_runs_project_id"),
    )
    idempotency_key: Mapped[str] = mapped_column(HashChar, nullable=False)
    scan_type: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False)
    trigger_type: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'manual'"))
    query_text: Mapped[str | None] = mapped_column(mysql.TEXT())
    entry_url: Mapped[str | None] = mapped_column(mysql.TEXT())
    status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'queued'"))
    started_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    finished_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    error_message: Mapped[str | None] = mapped_column(mysql.TEXT())
    stats_json: Mapped[dict[str, Any] | None] = mapped_column(mysql.JSON())


class ScanObservation(TimestampMixin, Base):
    __tablename__ = "scan_observations"
    __table_args__ = (
        CheckConstraint(
            "((observation_scope = 'raw' AND scan_run_id IS NOT NULL AND url IS NOT NULL "
            "AND content_hash IS NOT NULL) OR (observation_scope <> 'raw' AND "
            "(project_id IS NOT NULL OR candidate_id IS NOT NULL OR source_id IS NOT NULL)))",
            name=conv("ck_scan_obs_scope_owner"),
        ),
        Index("ix_scan_obs_scan_run_id", "scan_run_id"),
        Index("ix_scan_obs_run_status", "scan_run_id", "status"),
        Index("ix_scan_obs_project_id", "project_id"),
        Index("ix_scan_obs_candidate_id", "candidate_id"),
        Index("ix_scan_obs_source_id", "source_id"),
        Index("ix_scan_obs_content_hash", "content_hash"),
        UniqueConstraint("scan_run_id", "content_hash", name="uq_scan_obs_run_content_hash"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    scan_run_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("scan_runs.id", name="fk_scan_obs_scan_run_id"),
        nullable=False,
    )
    observation_scope: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False)
    project_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_scan_obs_project_id"),
    )
    candidate_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("project_candidates.id", name="fk_scan_obs_candidate_id"),
    )
    source_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("sources.id", name="fk_scan_obs_source_id"),
    )
    url: Mapped[str] = mapped_column(mysql.TEXT(), nullable=False)
    normalized_url_hash: Mapped[str | None] = mapped_column(HashChar)
    platform: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    author: Mapped[str | None] = mapped_column(mysql.VARCHAR(255))
    title: Mapped[str | None] = mapped_column(mysql.VARCHAR(512))
    summary: Mapped[str | None] = mapped_column(mysql.TEXT())
    content_text: Mapped[str | None] = mapped_column(mysql.LONGTEXT())
    raw_snapshot_path: Mapped[str | None] = mapped_column(mysql.TEXT())
    screenshot_path: Mapped[str | None] = mapped_column(mysql.TEXT())
    content_hash: Mapped[str] = mapped_column(HashChar, nullable=False)
    extracted_json: Mapped[dict[str, Any] | None] = mapped_column(mysql.JSON())
    extraction_method: Mapped[str | None] = mapped_column(mysql.VARCHAR(32))
    observed_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    published_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'captured'"))
    error_message: Mapped[str | None] = mapped_column(mysql.TEXT())
    payload: Mapped[dict[str, Any] | None] = mapped_column(mysql.JSON())


class EvidenceItem(TimestampMixin, Base):
    __tablename__ = "evidence_items"
    __table_args__ = (
        UniqueConstraint("project_id", "content_hash", name="uq_evidence_project_content_hash"),
        Index("ix_evidence_project_id", "project_id"),
        Index("ix_evidence_candidate_id", "candidate_id"),
        Index("ix_evidence_observation_id", "observation_id"),
        Index("ix_evidence_project_claim_captured", "project_id", "claim_type", "captured_at"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    project_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_evidence_project_id"),
    )
    candidate_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("project_candidates.id", name="fk_evidence_candidate_id"),
    )
    scan_observation_id: Mapped[int | None] = mapped_column(
        "observation_id",
        BigIntPk,
        ForeignKey("scan_observations.id", name="fk_evidence_observation_id"),
    )
    evidence_type: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False)
    claim_type: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False, server_default=text("'other'"))
    quote_text: Mapped[str] = mapped_column(mysql.TEXT(), nullable=False)
    claim: Mapped[str] = mapped_column(mysql.TEXT(), nullable=False)
    normalized_url: Mapped[str | None] = mapped_column(mysql.TEXT())
    normalized_url_hash: Mapped[str | None] = mapped_column(HashChar)
    credibility_score: Mapped[Decimal | None] = mapped_column(ScoreValue)
    captured_at: Mapped[datetime] = mapped_column(UtcDateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    source_url: Mapped[str | None] = mapped_column(mysql.TEXT())
    content_hash: Mapped[str | None] = mapped_column(HashChar)


class Analysis(TimestampMixin, Base):
    __tablename__ = "analyses"
    __table_args__ = (
        UniqueConstraint(
            "project_id",
            "scan_run_id",
            "analysis_type",
            "analyzer_version",
            name="uq_analyses_project_run_type_ver",
        ),
        UniqueConstraint(
            "candidate_id",
            "scan_run_id",
            "analysis_type",
            "analyzer_version",
            name="uq_analyses_candidate_run_type_ver",
        ),
        CheckConstraint(
            "(project_id IS NOT NULL OR candidate_id IS NOT NULL)",
            name=conv("ck_analyses_project_or_candidate"),
        ),
        Index("ix_analyses_scan_run_id", "scan_run_id"),
        Index("ix_analyses_project_created_at", "project_id", "created_at"),
        Index("ix_analyses_candidate_created_at", "candidate_id", "created_at"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    project_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_analyses_project_id"),
    )
    candidate_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("project_candidates.id", name="fk_analyses_candidate_id"),
    )
    scan_run_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("scan_runs.id", name="fk_analyses_scan_run_id"),
        nullable=False,
    )
    analysis_type: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False)
    analyzer_version: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False)
    model_provider: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    model_name: Mapped[str | None] = mapped_column(mysql.VARCHAR(128))
    prompt_version: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    schema_version: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    input_hash: Mapped[str | None] = mapped_column(HashChar)
    output_hash: Mapped[str | None] = mapped_column(HashChar)
    output_schema_version: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    evidence_ids_json: Mapped[dict[str, Any] | None] = mapped_column(mysql.JSON())
    project_source_ids_json: Mapped[dict[str, Any] | None] = mapped_column(mysql.JSON())
    status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'complete'"))
    confidence: Mapped[Decimal | None] = mapped_column(ScoreValue)
    summary: Mapped[str | None] = mapped_column(mysql.TEXT())
    result_json: Mapped[dict[str, Any] | None] = mapped_column("result", mysql.JSON())
    citations_json: Mapped[dict[str, Any] | None] = mapped_column(mysql.JSON())
    review_status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'ai_only'"))
    error_message: Mapped[str | None] = mapped_column(mysql.TEXT())


class Score(TimestampMixin, Base):
    __tablename__ = "scores"
    __table_args__ = (
        Index("ix_scores_project_id", "project_id"),
        Index("ix_scores_analysis_id", "analysis_id"),
        Index("ix_scores_scan_run_id", "scan_run_id"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    project_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_scores_project_id"),
        nullable=False,
    )
    analysis_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("analyses.id", name="fk_scores_analysis_id"),
    )
    scan_run_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("scan_runs.id", name="fk_scores_scan_run_id"),
    )
    total_score: Mapped[Decimal] = mapped_column("overall_score", ScoreValue, nullable=False)
    score_model_version: Mapped[str] = mapped_column("scoring_version", mysql.VARCHAR(64), nullable=False)
    recommendation: Mapped[str | None] = mapped_column(mysql.VARCHAR(32))
    rationale: Mapped[str | None] = mapped_column(mysql.TEXT())
    confidence: Mapped[Decimal | None] = mapped_column(ScoreValue)


class ScoreComponent(TimestampMixin, Base):
    __tablename__ = "score_components"
    __table_args__ = (
        UniqueConstraint("score_id", "dimension", name="uq_score_components_dimension"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    score_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("scores.id", name="fk_score_components_score_id"),
        nullable=False,
    )
    dimension: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False)
    score: Mapped[Decimal] = mapped_column(ScoreValue, nullable=False)
    weight: Mapped[Decimal] = mapped_column(WeightValue, nullable=False)
    rationale: Mapped[str | None] = mapped_column(mysql.TEXT())
    evidence_ids_json: Mapped[dict[str, Any] | None] = mapped_column(mysql.JSON())
    confidence: Mapped[Decimal | None] = mapped_column(ScoreValue)


class Opportunity(TimestampMixin, Base):
    __tablename__ = "opportunities"
    __table_args__ = (
        UniqueConstraint("project_id", "scan_run_id", "fingerprint", name="uq_opportunities_project_run_fp"),
        Index("ix_opportunities_scan_run_id", "scan_run_id"),
        Index("ix_opportunities_project_status_priority_created", "project_id", "status", "priority", "created_at"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    project_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_opportunities_project_id"),
        nullable=False,
    )
    scan_run_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("scan_runs.id", name="fk_opportunities_scan_run_id"),
        nullable=False,
    )
    analysis_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("analyses.id", name="fk_opportunities_analysis_id"),
    )
    score_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("scores.id", name="fk_opportunities_score_id"),
    )
    fingerprint: Mapped[str] = mapped_column(HashChar, nullable=False)
    opportunity_type: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False, server_default=text("'other'"))
    title: Mapped[str] = mapped_column(mysql.VARCHAR(255), nullable=False)
    thesis: Mapped[str | None] = mapped_column(mysql.TEXT())
    steps_summary: Mapped[str | None] = mapped_column(mysql.TEXT())
    why_this_matters: Mapped[str | None] = mapped_column(mysql.TEXT())
    why_now: Mapped[str | None] = mapped_column(mysql.TEXT())
    recommended_action: Mapped[str | None] = mapped_column(mysql.TEXT())
    main_risks: Mapped[str | None] = mapped_column(mysql.TEXT())
    expected_cost_amount: Mapped[Decimal | None] = mapped_column(MoneyAmount)
    expected_cost_currency: Mapped[str | None] = mapped_column(mysql.CHAR(3, charset="ascii", collation="ascii_bin"))
    expected_reward_text: Mapped[str | None] = mapped_column(mysql.TEXT())
    expected_net_value: Mapped[Decimal | None] = mapped_column(MoneyAmount)
    expected_probability: Mapped[Decimal | None] = mapped_column(ScoreValue)
    risk_level: Mapped[str | None] = mapped_column(mysql.VARCHAR(32))
    confidence: Mapped[Decimal | None] = mapped_column(ScoreValue)
    priority: Mapped[int] = mapped_column(mysql.INTEGER(unsigned=True), nullable=False, server_default=text("0"))
    status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'discovered'"))
    detected_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    starts_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    deadline_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    expires_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    last_verified_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    evidence_ids_json: Mapped[dict[str, Any] | None] = mapped_column(mysql.JSON())
    disclaimer: Mapped[str | None] = mapped_column(mysql.TEXT())
    deleted_at: Mapped[datetime | None] = mapped_column(UtcDateTime)


class ActionItem(TimestampMixin, Base):
    __tablename__ = "action_items"
    __table_args__ = (
        UniqueConstraint("opportunity_id", "fingerprint", name="uq_action_items_opp_fp"),
        Index("ix_action_items_project_status_due", "project_id", "status", "due_at"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    project_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_action_items_project_id"),
        nullable=False,
    )
    opportunity_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("opportunities.id", name="fk_action_items_opportunity_id"),
        nullable=False,
    )
    scan_run_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("scan_runs.id", name="fk_action_items_scan_run_id"),
    )
    fingerprint: Mapped[str] = mapped_column(HashChar, nullable=False)
    action_type: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False, server_default=text("'other'"))
    title: Mapped[str] = mapped_column(mysql.VARCHAR(255), nullable=False)
    description: Mapped[str | None] = mapped_column(mysql.TEXT())
    steps_json: Mapped[dict[str, Any] | None] = mapped_column(mysql.JSON())
    estimated_cost_amount: Mapped[Decimal | None] = mapped_column(MoneyAmount)
    estimated_cost_currency: Mapped[str | None] = mapped_column(mysql.CHAR(3, charset="ascii", collation="ascii_bin"))
    estimated_time_minutes: Mapped[int | None] = mapped_column(mysql.INTEGER(unsigned=True))
    prerequisites_json: Mapped[dict[str, Any] | None] = mapped_column(mysql.JSON())
    risk_level: Mapped[str | None] = mapped_column(mysql.VARCHAR(32))
    priority: Mapped[int] = mapped_column(mysql.INTEGER(unsigned=True), nullable=False, server_default=text("0"))
    status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'open'"))
    due_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    proof_url: Mapped[str | None] = mapped_column(mysql.TEXT())
    completed_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    created_by_type: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'system'"))
    owner: Mapped[str | None] = mapped_column(mysql.VARCHAR(255))
    deleted_at: Mapped[datetime | None] = mapped_column(UtcDateTime)


class RoiRecord(TimestampMixin, Base):
    __tablename__ = "roi_records"
    __table_args__ = (
        Index("ix_roi_records_opportunity_id", "opportunity_id"),
        Index("ix_roi_records_project_period_end", "project_id", "period_end"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    project_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_roi_records_project_id"),
        nullable=False,
    )
    opportunity_id: Mapped[int] = mapped_column(
        BigIntPk,
        ForeignKey("opportunities.id", name="fk_roi_records_opportunity_id"),
        nullable=False,
    )
    action_item_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("action_items.id", name="fk_roi_records_action_item_id"),
    )
    scan_run_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("scan_runs.id", name="fk_roi_records_scan_run_id"),
    )
    cost_amount: Mapped[Decimal] = mapped_column(MoneyAmount, nullable=False)
    cost_currency: Mapped[str] = mapped_column(mysql.CHAR(3, charset="ascii", collation="ascii_bin"), nullable=False)
    gas_amount: Mapped[Decimal | None] = mapped_column(MoneyAmount)
    labor_hours: Mapped[Decimal | None] = mapped_column(mysql.DECIMAL(10, 2))
    return_amount: Mapped[Decimal] = mapped_column("revenue_amount", MoneyAmount, nullable=False)
    return_currency: Mapped[str] = mapped_column("currency", mysql.CHAR(3, charset="ascii", collation="ascii_bin"), nullable=False)
    realized_status: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False, server_default=text("'unrealized'"))
    valuation_time: Mapped[datetime | None] = mapped_column(UtcDateTime)
    price_source: Mapped[str | None] = mapped_column(mysql.TEXT())
    attribution_method: Mapped[str | None] = mapped_column(mysql.VARCHAR(64))
    confidence: Mapped[Decimal | None] = mapped_column(ScoreValue)
    evidence_url: Mapped[str | None] = mapped_column(mysql.TEXT())
    notes: Mapped[str | None] = mapped_column(mysql.TEXT())
    period_start: Mapped[datetime | None] = mapped_column(UtcDateTime)
    period_end: Mapped[datetime | None] = mapped_column(UtcDateTime)


class RiskAssessment(TimestampMixin, Base):
    __tablename__ = "risk_assessments"
    __table_args__ = (
        Index("ix_risk_project_severity", "project_id", "severity"),
        Index("ix_risk_opportunity_id", "opportunity_id"),
        MysqlTableOptions,
    )

    id: Mapped[int] = pk_column()
    project_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("projects.id", name="fk_risk_project_id"),
    )
    opportunity_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("opportunities.id", name="fk_risk_opportunity_id"),
    )
    action_item_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("action_items.id", name="fk_risk_action_item_id"),
    )
    scan_run_id: Mapped[int | None] = mapped_column(
        BigIntPk,
        ForeignKey("scan_runs.id", name="fk_risk_scan_run_id"),
    )
    risk_type: Mapped[str] = mapped_column(mysql.VARCHAR(64), nullable=False)
    severity: Mapped[str] = mapped_column(mysql.VARCHAR(32), nullable=False)
    description: Mapped[str | None] = mapped_column(mysql.TEXT())
    mitigation: Mapped[str | None] = mapped_column(mysql.TEXT())
    evidence_ids_json: Mapped[dict[str, Any] | None] = mapped_column(mysql.JSON())
