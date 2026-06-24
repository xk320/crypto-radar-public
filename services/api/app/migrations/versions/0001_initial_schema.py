"""Initial MySQL schema.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-06-22
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import mysql


revision: str = "0001_initial_schema"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


BIGINT_ID = mysql.BIGINT(unsigned=True)
DATETIME_MS = mysql.DATETIME(fsp=3)
HASH_CHAR = mysql.CHAR(64, charset="ascii", collation="ascii_bin")
MONEY = mysql.DECIMAL(28, 10)
SCORE = mysql.DECIMAL(5, 2)
WEIGHT = mysql.DECIMAL(5, 4)


def table_options() -> dict[str, str]:
    return {
        "mysql_engine": "InnoDB",
        "mysql_charset": "utf8mb4",
        "mysql_collate": "utf8mb4_0900_ai_ci",
        "mysql_row_format": "DYNAMIC",
    }


def id_column() -> sa.Column:
    return sa.Column("id", BIGINT_ID, autoincrement=True, nullable=False)


def timestamp_columns() -> list[sa.Column]:
    return [
        sa.Column("created_at", DATETIME_MS, nullable=False, server_default=sa.text("CURRENT_TIMESTAMP(3)")),
        sa.Column(
            "updated_at",
            DATETIME_MS,
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)"),
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "projects",
        id_column(),
        sa.Column("slug", mysql.VARCHAR(191, charset="ascii", collation="ascii_bin"), nullable=False),
        sa.Column("canonical_name", mysql.VARCHAR(255), nullable=False),
        sa.Column("summary", mysql.TEXT(), nullable=True),
        sa.Column("website_url", mysql.TEXT(), nullable=True),
        sa.Column("x_handle", mysql.VARCHAR(64), nullable=True),
        sa.Column("primary_chain", mysql.VARCHAR(64), nullable=True),
        sa.Column("category", mysql.VARCHAR(64), nullable=True),
        sa.Column("status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'active'")),
        sa.Column("risk_level", mysql.VARCHAR(32), nullable=True),
        sa.Column("current_score", SCORE, nullable=True),
        sa.Column("confidence", SCORE, nullable=True),
        sa.Column("first_seen_at", DATETIME_MS, nullable=True),
        sa.Column("last_analyzed_at", DATETIME_MS, nullable=True),
        sa.Column("duplicate_of_project_id", BIGINT_ID, nullable=True),
        sa.Column("deleted_at", DATETIME_MS, nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["duplicate_of_project_id"], ["projects.id"], name="fk_projects_duplicate_of"),
        sa.PrimaryKeyConstraint("id", name="pk_projects"),
        sa.UniqueConstraint("slug", name="uq_projects_slug"),
        **table_options(),
    )
    op.create_index("ix_projects_status", "projects", ["status"])
    op.create_index("ix_projects_last_analyzed_at", "projects", ["last_analyzed_at"])

    op.create_table(
        "sources",
        id_column(),
        sa.Column("source_type", mysql.VARCHAR(64), nullable=False),
        sa.Column("name", mysql.VARCHAR(255), nullable=True),
        sa.Column("url", mysql.TEXT(), nullable=False),
        sa.Column("normalized_url_hash", HASH_CHAR, nullable=True),
        sa.Column("source_fingerprint", HASH_CHAR, nullable=False),
        sa.Column("external_id", mysql.VARCHAR(191, charset="ascii", collation="ascii_bin"), nullable=True),
        sa.Column("trust_level", mysql.VARCHAR(32), nullable=True),
        sa.Column("status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'active'")),
        sa.Column("title", mysql.VARCHAR(512), nullable=True),
        sa.Column("deleted_at", DATETIME_MS, nullable=True),
        sa.Column("metadata", mysql.JSON(), nullable=True),
        *timestamp_columns(),
        sa.PrimaryKeyConstraint("id", name="pk_sources"),
        sa.UniqueConstraint("source_fingerprint", name="uq_sources_fingerprint"),
        **table_options(),
    )
    op.create_index("ix_sources_normalized_url_hash", "sources", ["normalized_url_hash"])

    op.create_table(
        "project_sources",
        id_column(),
        sa.Column("project_id", BIGINT_ID, nullable=False),
        sa.Column("source_id", BIGINT_ID, nullable=False),
        sa.Column("relationship_type", mysql.VARCHAR(64), nullable=False, server_default=sa.text("'tracked'")),
        sa.Column("source_role", mysql.VARCHAR(64), nullable=True),
        sa.Column("handle", mysql.VARCHAR(191), nullable=True),
        sa.Column("external_id", mysql.VARCHAR(191, charset="ascii", collation="ascii_bin"), nullable=True),
        sa.Column("is_primary", mysql.BOOLEAN(), nullable=False, server_default=sa.text("0")),
        sa.Column("verified_status", mysql.VARCHAR(32), nullable=True),
        sa.Column("last_verified_at", DATETIME_MS, nullable=True),
        sa.Column("deleted_at", DATETIME_MS, nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_project_sources_project_id"),
        sa.ForeignKeyConstraint(["source_id"], ["sources.id"], name="fk_project_sources_source_id"),
        sa.PrimaryKeyConstraint("id", name="pk_project_sources"),
        sa.UniqueConstraint("project_id", "source_id", name="uq_project_sources_pair"),
        **table_options(),
    )
    op.create_index("ix_project_sources_source_id", "project_sources", ["source_id"])

    op.create_table(
        "project_assets",
        id_column(),
        sa.Column("project_id", BIGINT_ID, nullable=False),
        sa.Column("asset_type", mysql.VARCHAR(64), nullable=False),
        sa.Column("symbol", mysql.VARCHAR(64), nullable=True),
        sa.Column("contract_address", mysql.VARCHAR(191, charset="ascii", collation="ascii_bin"), nullable=True),
        sa.Column("chain", mysql.VARCHAR(64), nullable=True),
        sa.Column("asset_fingerprint", HASH_CHAR, nullable=False),
        sa.Column("is_primary", mysql.BOOLEAN(), nullable=False, server_default=sa.text("0")),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_project_assets_project_id"),
        sa.PrimaryKeyConstraint("id", name="pk_project_assets"),
        sa.UniqueConstraint("asset_fingerprint", name="uq_project_assets_fingerprint"),
        **table_options(),
    )
    op.create_index("ix_project_assets_project_id", "project_assets", ["project_id"])

    op.create_table(
        "scan_runs",
        id_column(),
        sa.Column("project_id", BIGINT_ID, nullable=True),
        sa.Column("idempotency_key", HASH_CHAR, nullable=False),
        sa.Column("scan_type", mysql.VARCHAR(64), nullable=False),
        sa.Column("trigger_type", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'manual'")),
        sa.Column("query_text", mysql.TEXT(), nullable=True),
        sa.Column("entry_url", mysql.TEXT(), nullable=True),
        sa.Column("status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'queued'")),
        sa.Column("started_at", DATETIME_MS, nullable=True),
        sa.Column("finished_at", DATETIME_MS, nullable=True),
        sa.Column("error_message", mysql.TEXT(), nullable=True),
        sa.Column("stats_json", mysql.JSON(), nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_scan_runs_project_id"),
        sa.PrimaryKeyConstraint("id", name="pk_scan_runs"),
        sa.UniqueConstraint("idempotency_key", name="uq_scan_runs_idempotency"),
        **table_options(),
    )
    op.create_index("ix_scan_runs_project_id", "scan_runs", ["project_id"])
    op.create_index("ix_scan_runs_status_created_at", "scan_runs", ["status", "created_at"])
    op.create_index("ix_scan_runs_started_at", "scan_runs", ["started_at"])

    op.create_table(
        "project_candidates",
        id_column(),
        sa.Column("scan_run_id", BIGINT_ID, nullable=True),
        sa.Column("project_id", BIGINT_ID, nullable=True),
        sa.Column("candidate_fingerprint", HASH_CHAR, nullable=False),
        sa.Column("raw_name", mysql.VARCHAR(255), nullable=False),
        sa.Column("normalized_name", mysql.VARCHAR(255), nullable=True),
        sa.Column("candidate_url", mysql.TEXT(), nullable=True),
        sa.Column("platform", mysql.VARCHAR(64), nullable=True),
        sa.Column("chain_hint", mysql.VARCHAR(64), nullable=True),
        sa.Column("token_symbol_hint", mysql.VARCHAR(64), nullable=True),
        sa.Column("confidence", SCORE, nullable=True),
        sa.Column("decision_status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'new'")),
        sa.Column("merged_project_id", BIGINT_ID, nullable=True),
        sa.Column("reason", mysql.TEXT(), nullable=True),
        sa.Column("metadata", mysql.JSON(), nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["merged_project_id"], ["projects.id"], name="fk_project_candidates_merged_project_id"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_project_candidates_project_id"),
        sa.ForeignKeyConstraint(["scan_run_id"], ["scan_runs.id"], name="fk_project_candidates_scan_run_id"),
        sa.PrimaryKeyConstraint("id", name="pk_project_candidates"),
        **table_options(),
    )
    op.create_index("ix_project_candidates_scan_run_id", "project_candidates", ["scan_run_id"])
    op.create_index("ix_project_candidates_project_id", "project_candidates", ["project_id"])
    op.create_index("ix_project_candidates_fingerprint", "project_candidates", ["candidate_fingerprint"])

    op.create_table(
        "scan_observations",
        id_column(),
        sa.Column("scan_run_id", BIGINT_ID, nullable=False),
        sa.Column("observation_scope", mysql.VARCHAR(32), nullable=False),
        sa.Column("project_id", BIGINT_ID, nullable=True),
        sa.Column("candidate_id", BIGINT_ID, nullable=True),
        sa.Column("source_id", BIGINT_ID, nullable=True),
        sa.Column("url", mysql.TEXT(), nullable=False),
        sa.Column("normalized_url_hash", HASH_CHAR, nullable=True),
        sa.Column("platform", mysql.VARCHAR(64), nullable=True),
        sa.Column("author", mysql.VARCHAR(255), nullable=True),
        sa.Column("title", mysql.VARCHAR(512), nullable=True),
        sa.Column("summary", mysql.TEXT(), nullable=True),
        sa.Column("content_text", mysql.LONGTEXT(), nullable=True),
        sa.Column("raw_snapshot_path", mysql.TEXT(), nullable=True),
        sa.Column("screenshot_path", mysql.TEXT(), nullable=True),
        sa.Column("content_hash", HASH_CHAR, nullable=False),
        sa.Column("extracted_json", mysql.JSON(), nullable=True),
        sa.Column("extraction_method", mysql.VARCHAR(32), nullable=True),
        sa.Column("observed_at", DATETIME_MS, nullable=False, server_default=sa.text("CURRENT_TIMESTAMP(3)")),
        sa.Column("published_at", DATETIME_MS, nullable=True),
        sa.Column("status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'captured'")),
        sa.Column("error_message", mysql.TEXT(), nullable=True),
        sa.Column("payload", mysql.JSON(), nullable=True),
        *timestamp_columns(),
        sa.CheckConstraint(
            "((observation_scope = 'raw' AND scan_run_id IS NOT NULL AND url IS NOT NULL "
            "AND content_hash IS NOT NULL) OR (observation_scope <> 'raw' AND "
            "(project_id IS NOT NULL OR candidate_id IS NOT NULL OR source_id IS NOT NULL)))",
            name=op.f("ck_scan_obs_scope_owner"),
        ),
        sa.ForeignKeyConstraint(["candidate_id"], ["project_candidates.id"], name="fk_scan_obs_candidate_id"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_scan_obs_project_id"),
        sa.ForeignKeyConstraint(["scan_run_id"], ["scan_runs.id"], name="fk_scan_obs_scan_run_id"),
        sa.ForeignKeyConstraint(["source_id"], ["sources.id"], name="fk_scan_obs_source_id"),
        sa.PrimaryKeyConstraint("id", name="pk_scan_observations"),
        sa.UniqueConstraint("scan_run_id", "content_hash", name="uq_scan_obs_run_content_hash"),
        **table_options(),
    )
    op.create_index("ix_scan_obs_scan_run_id", "scan_observations", ["scan_run_id"])
    op.create_index("ix_scan_obs_run_status", "scan_observations", ["scan_run_id", "status"])
    op.create_index("ix_scan_obs_project_id", "scan_observations", ["project_id"])
    op.create_index("ix_scan_obs_candidate_id", "scan_observations", ["candidate_id"])
    op.create_index("ix_scan_obs_source_id", "scan_observations", ["source_id"])
    op.create_index("ix_scan_obs_content_hash", "scan_observations", ["content_hash"])

    op.create_table(
        "evidence_items",
        id_column(),
        sa.Column("project_id", BIGINT_ID, nullable=True),
        sa.Column("candidate_id", BIGINT_ID, nullable=True),
        sa.Column("observation_id", BIGINT_ID, nullable=True),
        sa.Column("evidence_type", mysql.VARCHAR(64), nullable=False),
        sa.Column("claim_type", mysql.VARCHAR(64), nullable=False, server_default=sa.text("'other'")),
        sa.Column("quote_text", mysql.TEXT(), nullable=False),
        sa.Column("claim", mysql.TEXT(), nullable=False),
        sa.Column("normalized_url", mysql.TEXT(), nullable=True),
        sa.Column("normalized_url_hash", HASH_CHAR, nullable=True),
        sa.Column("credibility_score", SCORE, nullable=True),
        sa.Column("captured_at", DATETIME_MS, nullable=False, server_default=sa.text("CURRENT_TIMESTAMP(3)")),
        sa.Column("source_url", mysql.TEXT(), nullable=True),
        sa.Column("content_hash", HASH_CHAR, nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["candidate_id"], ["project_candidates.id"], name="fk_evidence_candidate_id"),
        sa.ForeignKeyConstraint(["observation_id"], ["scan_observations.id"], name="fk_evidence_observation_id"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_evidence_project_id"),
        sa.PrimaryKeyConstraint("id", name="pk_evidence_items"),
        **table_options(),
    )
    op.create_index("ix_evidence_project_id", "evidence_items", ["project_id"])
    op.create_index("ix_evidence_candidate_id", "evidence_items", ["candidate_id"])
    op.create_index("ix_evidence_observation_id", "evidence_items", ["observation_id"])
    op.create_index("ix_evidence_project_claim_captured", "evidence_items", ["project_id", "claim_type", "captured_at"])

    op.create_table(
        "analyses",
        id_column(),
        sa.Column("project_id", BIGINT_ID, nullable=False),
        sa.Column("scan_run_id", BIGINT_ID, nullable=False),
        sa.Column("analysis_type", mysql.VARCHAR(64), nullable=False),
        sa.Column("analyzer_version", mysql.VARCHAR(64), nullable=False),
        sa.Column("model_provider", mysql.VARCHAR(64), nullable=True),
        sa.Column("model_name", mysql.VARCHAR(128), nullable=True),
        sa.Column("prompt_version", mysql.VARCHAR(64), nullable=True),
        sa.Column("schema_version", mysql.VARCHAR(64), nullable=True),
        sa.Column("input_hash", HASH_CHAR, nullable=True),
        sa.Column("output_hash", HASH_CHAR, nullable=True),
        sa.Column("output_schema_version", mysql.VARCHAR(64), nullable=True),
        sa.Column("evidence_ids_json", mysql.JSON(), nullable=True),
        sa.Column("project_source_ids_json", mysql.JSON(), nullable=True),
        sa.Column("status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'complete'")),
        sa.Column("confidence", SCORE, nullable=True),
        sa.Column("summary", mysql.TEXT(), nullable=True),
        sa.Column("result", mysql.JSON(), nullable=True),
        sa.Column("citations_json", mysql.JSON(), nullable=True),
        sa.Column("review_status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'ai_only'")),
        sa.Column("error_message", mysql.TEXT(), nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_analyses_project_id"),
        sa.ForeignKeyConstraint(["scan_run_id"], ["scan_runs.id"], name="fk_analyses_scan_run_id"),
        sa.PrimaryKeyConstraint("id", name="pk_analyses"),
        sa.UniqueConstraint(
            "project_id",
            "scan_run_id",
            "analysis_type",
            "analyzer_version",
            name="uq_analyses_project_run_type_ver",
        ),
        **table_options(),
    )
    op.create_index("ix_analyses_scan_run_id", "analyses", ["scan_run_id"])
    op.create_index("ix_analyses_project_created_at", "analyses", ["project_id", "created_at"])

    op.create_table(
        "scores",
        id_column(),
        sa.Column("project_id", BIGINT_ID, nullable=False),
        sa.Column("analysis_id", BIGINT_ID, nullable=True),
        sa.Column("scan_run_id", BIGINT_ID, nullable=True),
        sa.Column("overall_score", SCORE, nullable=False),
        sa.Column("scoring_version", mysql.VARCHAR(64), nullable=False),
        sa.Column("recommendation", mysql.VARCHAR(32), nullable=True),
        sa.Column("rationale", mysql.TEXT(), nullable=True),
        sa.Column("confidence", SCORE, nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["analysis_id"], ["analyses.id"], name="fk_scores_analysis_id"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_scores_project_id"),
        sa.ForeignKeyConstraint(["scan_run_id"], ["scan_runs.id"], name="fk_scores_scan_run_id"),
        sa.PrimaryKeyConstraint("id", name="pk_scores"),
        **table_options(),
    )
    op.create_index("ix_scores_project_id", "scores", ["project_id"])
    op.create_index("ix_scores_analysis_id", "scores", ["analysis_id"])
    op.create_index("ix_scores_scan_run_id", "scores", ["scan_run_id"])

    op.create_table(
        "score_components",
        id_column(),
        sa.Column("score_id", BIGINT_ID, nullable=False),
        sa.Column("dimension", mysql.VARCHAR(64), nullable=False),
        sa.Column("score", SCORE, nullable=False),
        sa.Column("weight", WEIGHT, nullable=False),
        sa.Column("rationale", mysql.TEXT(), nullable=True),
        sa.Column("evidence_ids_json", mysql.JSON(), nullable=True),
        sa.Column("confidence", SCORE, nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["score_id"], ["scores.id"], name="fk_score_components_score_id"),
        sa.PrimaryKeyConstraint("id", name="pk_score_components"),
        sa.UniqueConstraint("score_id", "dimension", name="uq_score_components_dimension"),
        **table_options(),
    )

    op.create_table(
        "opportunities",
        id_column(),
        sa.Column("project_id", BIGINT_ID, nullable=False),
        sa.Column("scan_run_id", BIGINT_ID, nullable=False),
        sa.Column("analysis_id", BIGINT_ID, nullable=True),
        sa.Column("score_id", BIGINT_ID, nullable=True),
        sa.Column("fingerprint", HASH_CHAR, nullable=False),
        sa.Column("opportunity_type", mysql.VARCHAR(64), nullable=False, server_default=sa.text("'other'")),
        sa.Column("title", mysql.VARCHAR(255), nullable=False),
        sa.Column("thesis", mysql.TEXT(), nullable=True),
        sa.Column("steps_summary", mysql.TEXT(), nullable=True),
        sa.Column("why_this_matters", mysql.TEXT(), nullable=True),
        sa.Column("why_now", mysql.TEXT(), nullable=True),
        sa.Column("recommended_action", mysql.TEXT(), nullable=True),
        sa.Column("main_risks", mysql.TEXT(), nullable=True),
        sa.Column("expected_cost_amount", MONEY, nullable=True),
        sa.Column("expected_cost_currency", mysql.CHAR(3, charset="ascii", collation="ascii_bin"), nullable=True),
        sa.Column("expected_reward_text", mysql.TEXT(), nullable=True),
        sa.Column("expected_net_value", MONEY, nullable=True),
        sa.Column("expected_probability", SCORE, nullable=True),
        sa.Column("risk_level", mysql.VARCHAR(32), nullable=True),
        sa.Column("confidence", SCORE, nullable=True),
        sa.Column("priority", mysql.INTEGER(unsigned=True), nullable=False, server_default=sa.text("0")),
        sa.Column("status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'discovered'")),
        sa.Column("detected_at", DATETIME_MS, nullable=True),
        sa.Column("starts_at", DATETIME_MS, nullable=True),
        sa.Column("deadline_at", DATETIME_MS, nullable=True),
        sa.Column("expires_at", DATETIME_MS, nullable=True),
        sa.Column("last_verified_at", DATETIME_MS, nullable=True),
        sa.Column("evidence_ids_json", mysql.JSON(), nullable=True),
        sa.Column("disclaimer", mysql.TEXT(), nullable=True),
        sa.Column("deleted_at", DATETIME_MS, nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["analysis_id"], ["analyses.id"], name="fk_opportunities_analysis_id"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_opportunities_project_id"),
        sa.ForeignKeyConstraint(["scan_run_id"], ["scan_runs.id"], name="fk_opportunities_scan_run_id"),
        sa.ForeignKeyConstraint(["score_id"], ["scores.id"], name="fk_opportunities_score_id"),
        sa.PrimaryKeyConstraint("id", name="pk_opportunities"),
        sa.UniqueConstraint("project_id", "scan_run_id", "fingerprint", name="uq_opportunities_project_run_fp"),
        **table_options(),
    )
    op.create_index("ix_opportunities_scan_run_id", "opportunities", ["scan_run_id"])
    op.create_index(
        "ix_opportunities_project_status_priority_created",
        "opportunities",
        ["project_id", "status", "priority", "created_at"],
    )

    op.create_table(
        "action_items",
        id_column(),
        sa.Column("project_id", BIGINT_ID, nullable=False),
        sa.Column("opportunity_id", BIGINT_ID, nullable=False),
        sa.Column("scan_run_id", BIGINT_ID, nullable=True),
        sa.Column("fingerprint", HASH_CHAR, nullable=False),
        sa.Column("action_type", mysql.VARCHAR(64), nullable=False, server_default=sa.text("'other'")),
        sa.Column("title", mysql.VARCHAR(255), nullable=False),
        sa.Column("description", mysql.TEXT(), nullable=True),
        sa.Column("steps_json", mysql.JSON(), nullable=True),
        sa.Column("estimated_cost_amount", MONEY, nullable=True),
        sa.Column("estimated_cost_currency", mysql.CHAR(3, charset="ascii", collation="ascii_bin"), nullable=True),
        sa.Column("estimated_time_minutes", mysql.INTEGER(unsigned=True), nullable=True),
        sa.Column("prerequisites_json", mysql.JSON(), nullable=True),
        sa.Column("risk_level", mysql.VARCHAR(32), nullable=True),
        sa.Column("priority", mysql.INTEGER(unsigned=True), nullable=False, server_default=sa.text("0")),
        sa.Column("status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'open'")),
        sa.Column("due_at", DATETIME_MS, nullable=True),
        sa.Column("proof_url", mysql.TEXT(), nullable=True),
        sa.Column("completed_at", DATETIME_MS, nullable=True),
        sa.Column("created_by_type", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'system'")),
        sa.Column("owner", mysql.VARCHAR(255), nullable=True),
        sa.Column("deleted_at", DATETIME_MS, nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["opportunity_id"], ["opportunities.id"], name="fk_action_items_opportunity_id"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_action_items_project_id"),
        sa.ForeignKeyConstraint(["scan_run_id"], ["scan_runs.id"], name="fk_action_items_scan_run_id"),
        sa.PrimaryKeyConstraint("id", name="pk_action_items"),
        sa.UniqueConstraint("opportunity_id", "fingerprint", name="uq_action_items_opp_fp"),
        **table_options(),
    )
    op.create_index("ix_action_items_project_status_due", "action_items", ["project_id", "status", "due_at"])

    op.create_table(
        "roi_records",
        id_column(),
        sa.Column("project_id", BIGINT_ID, nullable=False),
        sa.Column("opportunity_id", BIGINT_ID, nullable=False),
        sa.Column("action_item_id", BIGINT_ID, nullable=True),
        sa.Column("scan_run_id", BIGINT_ID, nullable=True),
        sa.Column("period_start", DATETIME_MS, nullable=True),
        sa.Column("period_end", DATETIME_MS, nullable=True),
        sa.Column("cost_amount", MONEY, nullable=False),
        sa.Column("cost_currency", mysql.CHAR(3, charset="ascii", collation="ascii_bin"), nullable=False),
        sa.Column("gas_amount", MONEY, nullable=True),
        sa.Column("labor_hours", mysql.DECIMAL(10, 2), nullable=True),
        sa.Column("revenue_amount", MONEY, nullable=False),
        sa.Column("currency", mysql.CHAR(3, charset="ascii", collation="ascii_bin"), nullable=False),
        sa.Column("realized_status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'unrealized'")),
        sa.Column("valuation_time", DATETIME_MS, nullable=True),
        sa.Column("price_source", mysql.TEXT(), nullable=True),
        sa.Column("attribution_method", mysql.VARCHAR(64), nullable=True),
        sa.Column("confidence", SCORE, nullable=True),
        sa.Column("evidence_url", mysql.TEXT(), nullable=True),
        sa.Column("notes", mysql.TEXT(), nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["action_item_id"], ["action_items.id"], name="fk_roi_records_action_item_id"),
        sa.ForeignKeyConstraint(["opportunity_id"], ["opportunities.id"], name="fk_roi_records_opportunity_id"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_roi_records_project_id"),
        sa.ForeignKeyConstraint(["scan_run_id"], ["scan_runs.id"], name="fk_roi_records_scan_run_id"),
        sa.PrimaryKeyConstraint("id", name="pk_roi_records"),
        **table_options(),
    )
    op.create_index("ix_roi_records_opportunity_id", "roi_records", ["opportunity_id"])
    op.create_index("ix_roi_records_project_period_end", "roi_records", ["project_id", "period_end"])

    op.create_table(
        "risk_assessments",
        id_column(),
        sa.Column("project_id", BIGINT_ID, nullable=True),
        sa.Column("opportunity_id", BIGINT_ID, nullable=True),
        sa.Column("action_item_id", BIGINT_ID, nullable=True),
        sa.Column("scan_run_id", BIGINT_ID, nullable=True),
        sa.Column("risk_type", mysql.VARCHAR(64), nullable=False),
        sa.Column("severity", mysql.VARCHAR(32), nullable=False),
        sa.Column("description", mysql.TEXT(), nullable=True),
        sa.Column("mitigation", mysql.TEXT(), nullable=True),
        sa.Column("evidence_ids_json", mysql.JSON(), nullable=True),
        *timestamp_columns(),
        sa.ForeignKeyConstraint(["action_item_id"], ["action_items.id"], name="fk_risk_action_item_id"),
        sa.ForeignKeyConstraint(["opportunity_id"], ["opportunities.id"], name="fk_risk_opportunity_id"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], name="fk_risk_project_id"),
        sa.ForeignKeyConstraint(["scan_run_id"], ["scan_runs.id"], name="fk_risk_scan_run_id"),
        sa.PrimaryKeyConstraint("id", name="pk_risk_assessments"),
        **table_options(),
    )
    op.create_index("ix_risk_project_severity", "risk_assessments", ["project_id", "severity"])
    op.create_index("ix_risk_opportunity_id", "risk_assessments", ["opportunity_id"])


def downgrade() -> None:
    raise NotImplementedError("0001_initial_schema is forward-only; app users are not granted DROP.")
