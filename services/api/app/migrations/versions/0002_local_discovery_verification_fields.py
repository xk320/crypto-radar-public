"""Add local discovery verification fields.

Revision ID: 0002_local_discovery_fields
Revises: 0001_initial_schema
Create Date: 2026-06-22
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa
from sqlalchemy import text
from sqlalchemy.dialects import mysql


revision: str = "0002_local_discovery_fields"
down_revision: str | None = "0001_initial_schema"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


BIGINT_ID = mysql.BIGINT(unsigned=True)
DATETIME_MS = mysql.DATETIME(fsp=3)
HASH_CHAR = mysql.CHAR(64, charset="ascii", collation="ascii_bin")


def upgrade() -> None:
    assert_no_duplicate_rows(op.get_bind())

    op.add_column(
        "projects",
        sa.Column("verification_status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'unverified'")),
    )
    op.add_column(
        "projects",
        sa.Column("freshness_status", mysql.VARCHAR(32), nullable=False, server_default=sa.text("'unknown'")),
    )
    op.add_column("projects", sa.Column("verified_at", DATETIME_MS, nullable=True))
    op.add_column("projects", sa.Column("verification_method", mysql.VARCHAR(64), nullable=True))
    op.add_column("projects", sa.Column("discovery_source_url", mysql.TEXT(), nullable=True))
    op.add_column("projects", sa.Column("tracking_decision", mysql.VARCHAR(32), nullable=True))
    op.add_column("projects", sa.Column("verification_run_id", mysql.VARCHAR(64), nullable=True))
    op.add_column("projects", sa.Column("verification_audit_id", BIGINT_ID, nullable=True))
    op.create_index("ix_projects_verification_status", "projects", ["verification_status"])
    op.create_index("ix_projects_freshness_status", "projects", ["freshness_status"])

    op.add_column("analyses", sa.Column("candidate_id", BIGINT_ID, nullable=True))
    op.alter_column("analyses", "project_id", existing_type=BIGINT_ID, nullable=True)

    op.create_unique_constraint(
        "uq_project_candidates_fingerprint",
        "project_candidates",
        ["candidate_fingerprint"],
    )
    op.create_unique_constraint(
        "uq_evidence_project_content_hash",
        "evidence_items",
        ["project_id", "content_hash"],
    )
    op.create_unique_constraint(
        "uq_analyses_candidate_run_type_ver",
        "analyses",
        ["candidate_id", "scan_run_id", "analysis_type", "analyzer_version"],
    )
    op.create_check_constraint(
        "ck_analyses_project_or_candidate",
        "analyses",
        "project_id IS NOT NULL OR candidate_id IS NOT NULL",
    )
    op.create_index("ix_analyses_candidate_created_at", "analyses", ["candidate_id", "created_at"])
    op.create_foreign_key(
        "fk_analyses_candidate_id",
        "analyses",
        "project_candidates",
        ["candidate_id"],
        ["id"],
    )
    op.create_foreign_key(
        "fk_projects_verification_audit_id",
        "projects",
        "analyses",
        ["verification_audit_id"],
        ["id"],
    )


def downgrade() -> None:
    op.drop_constraint("fk_projects_verification_audit_id", "projects", type_="foreignkey")
    op.drop_constraint("fk_analyses_candidate_id", "analyses", type_="foreignkey")
    op.drop_index("ix_analyses_candidate_created_at", table_name="analyses")
    op.drop_constraint("ck_analyses_project_or_candidate", "analyses", type_="check")
    op.drop_constraint("uq_analyses_candidate_run_type_ver", "analyses", type_="unique")
    op.drop_constraint("uq_evidence_project_content_hash", "evidence_items", type_="unique")
    op.drop_constraint("uq_project_candidates_fingerprint", "project_candidates", type_="unique")

    op.alter_column("analyses", "project_id", existing_type=BIGINT_ID, nullable=False)
    op.drop_column("analyses", "candidate_id")

    op.drop_index("ix_projects_freshness_status", table_name="projects")
    op.drop_index("ix_projects_verification_status", table_name="projects")
    op.drop_column("projects", "verification_audit_id")
    op.drop_column("projects", "verification_run_id")
    op.drop_column("projects", "tracking_decision")
    op.drop_column("projects", "discovery_source_url")
    op.drop_column("projects", "verification_method")
    op.drop_column("projects", "verified_at")
    op.drop_column("projects", "freshness_status")
    op.drop_column("projects", "verification_status")


def assert_no_duplicate_rows(connection) -> None:
    checks = [
        (
            "project_candidates.candidate_fingerprint",
            """
            SELECT COUNT(*) FROM (
                SELECT candidate_fingerprint
                FROM project_candidates
                WHERE candidate_fingerprint IS NOT NULL
                GROUP BY candidate_fingerprint
                HAVING COUNT(*) > 1
            ) duplicates
            """,
        ),
        (
            "evidence_items(project_id, content_hash)",
            """
            SELECT COUNT(*) FROM (
                SELECT project_id, content_hash
                FROM evidence_items
                WHERE project_id IS NOT NULL AND content_hash IS NOT NULL
                GROUP BY project_id, content_hash
                HAVING COUNT(*) > 1
            ) duplicates
            """,
        ),
    ]
    for label, query in checks:
        duplicate_count = connection.execute(text(query)).scalar() or 0
        if duplicate_count:
            raise RuntimeError(f"迁移前检查失败：{label} 存在重复数据，必须人工核查后再迁移。")
