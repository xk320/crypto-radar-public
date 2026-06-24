from sqlalchemy import BigInteger, CheckConstraint, Index, UniqueConstraint
from sqlalchemy.dialects import mysql
from sqlalchemy.dialects.mysql import CHAR, DATETIME, DECIMAL
from sqlalchemy.schema import CreateTable

from app.models import Analysis, Base, EvidenceItem, Project, ProjectCandidate


CORE_TABLES = {
    "projects",
    "project_candidates",
    "sources",
    "project_sources",
    "project_assets",
    "scan_runs",
    "scan_observations",
    "evidence_items",
    "analyses",
    "scores",
    "score_components",
    "opportunities",
    "action_items",
    "roi_records",
    "risk_assessments",
}


def _unique_constraint(table_name: str, columns: tuple[str, ...]) -> UniqueConstraint:
    table = Base.metadata.tables[table_name]
    for constraint in table.constraints:
        if isinstance(constraint, UniqueConstraint):
            constrained_columns = tuple(column.name for column in constraint.columns)
            if constrained_columns == columns:
                return constraint
    raise AssertionError(f"{table_name} has no unique constraint on {columns}")


def _index(table_name: str, columns: tuple[str, ...]) -> Index:
    table = Base.metadata.tables[table_name]
    for index in table.indexes:
        indexed_columns = tuple(column.name for column in index.columns)
        if indexed_columns == columns:
            return index
    raise AssertionError(f"{table_name} has no index on {columns}")


def test_core_tables_are_registered() -> None:
    assert CORE_TABLES.issubset(Base.metadata.tables.keys())


def test_core_tables_have_unsigned_bigint_primary_keys() -> None:
    for table_name in CORE_TABLES:
        table = Base.metadata.tables[table_name]
        primary_key_columns = list(table.primary_key.columns)

        assert [column.name for column in primary_key_columns] == ["id"]
        id_column = primary_key_columns[0]
        assert isinstance(id_column.type, BigInteger)
        assert getattr(id_column.type, "unsigned", False) is True
        assert id_column.autoincrement is True


def test_core_tables_have_millisecond_utc_timestamps() -> None:
    for table_name in CORE_TABLES:
        table = Base.metadata.tables[table_name]

        for column_name in ("created_at", "updated_at"):
            column = table.c[column_name]
            assert isinstance(column.type, DATETIME)
            assert column.type.fsp == 3
            assert column.nullable is False


def test_updated_at_mysql_ddl_has_on_update_current_timestamp() -> None:
    table = Base.metadata.tables["projects"]
    ddl = str(CreateTable(table).compile(dialect=mysql.dialect()))

    assert "updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)" in ddl


def test_core_tables_declare_mysql_table_options() -> None:
    for table_name in CORE_TABLES:
        table = Base.metadata.tables[table_name]

        assert table.dialect_options["mysql"]["engine"] == "InnoDB"
        assert table.dialect_options["mysql"]["charset"] == "utf8mb4"
        assert table.dialect_options["mysql"]["collate"] == "utf8mb4_0900_ai_ci"
        assert table.dialect_options["mysql"]["row_format"] == "DYNAMIC"


def test_required_unique_not_null_columns_are_modelled() -> None:
    required = [
        ("projects", "slug", ("slug",)),
        ("scan_runs", "idempotency_key", ("idempotency_key",)),
        ("sources", "source_fingerprint", ("source_fingerprint",)),
        ("project_assets", "asset_fingerprint", ("asset_fingerprint",)),
    ]

    for table_name, column_name, unique_columns in required:
        column = Base.metadata.tables[table_name].c[column_name]
        assert column.nullable is False
        constraint = _unique_constraint(table_name, unique_columns)
        assert constraint.name is not None
        assert len(constraint.name) < 64


def test_required_composite_unique_constraints_are_modelled() -> None:
    required = [
        ("project_sources", ("project_id", "source_id")),
        ("analyses", ("project_id", "scan_run_id", "analysis_type", "analyzer_version")),
        ("score_components", ("score_id", "dimension")),
        ("opportunities", ("project_id", "scan_run_id", "fingerprint")),
        ("action_items", ("opportunity_id", "fingerprint")),
    ]

    for table_name, columns in required:
        constraint = _unique_constraint(table_name, columns)
        assert constraint.name is not None
        assert len(constraint.name) < 64


def test_required_design_indexes_are_modelled() -> None:
    required = [
        ("scan_runs", ("status", "created_at")),
        ("scan_runs", ("started_at",)),
        ("scan_observations", ("scan_run_id", "status")),
        ("evidence_items", ("project_id", "claim_type", "captured_at")),
        ("analyses", ("project_id", "created_at")),
        ("opportunities", ("project_id", "status", "priority", "created_at")),
        ("action_items", ("project_id", "status", "due_at")),
        ("roi_records", ("project_id", "period_end")),
        ("risk_assessments", ("project_id", "severity")),
    ]

    for table_name, columns in required:
        index = _index(table_name, columns)
        assert index.name is not None
        assert len(index.name) < 64


def test_required_design_fields_are_modelled() -> None:
    required_columns = {
        "scan_observations": {
            "normalized_url_hash",
            "platform",
            "author",
            "title",
            "summary",
            "content_text",
            "raw_snapshot_path",
            "screenshot_path",
            "extracted_json",
            "extraction_method",
            "published_at",
            "status",
            "error_message",
        },
        "evidence_items": {"claim_type", "quote_text", "normalized_url", "normalized_url_hash", "captured_at"},
        "opportunities": {"opportunity_type", "priority", "deadline_at", "evidence_ids_json"},
        "action_items": {"project_id", "scan_run_id", "action_type", "due_at", "steps_json"},
        "roi_records": {"project_id", "action_item_id", "scan_run_id", "gas_amount", "labor_hours"},
        "risk_assessments": {"project_id", "action_item_id", "scan_run_id", "description", "evidence_ids_json"},
    }

    for table_name, columns in required_columns.items():
        table_columns = set(Base.metadata.tables[table_name].c.keys())
        assert columns.issubset(table_columns)


def test_hash_columns_use_ascii_bin_char_64() -> None:
    required = [
        ("sources", "source_fingerprint"),
        ("project_assets", "asset_fingerprint"),
        ("scan_runs", "idempotency_key"),
        ("scan_observations", "content_hash"),
        ("opportunities", "fingerprint"),
        ("action_items", "fingerprint"),
    ]

    for table_name, column_name in required:
        column = Base.metadata.tables[table_name].c[column_name]
        assert isinstance(column.type, CHAR)
        assert column.type.length == 64
        assert getattr(column.type, "charset", None) == "ascii"
        assert getattr(column.type, "collation", None) == "ascii_bin"


def test_decimal_columns_use_required_precision() -> None:
    required = [
        ("scores", "overall_score", (5, 2)),
        ("score_components", "score", (5, 2)),
        ("score_components", "weight", (5, 4)),
        ("opportunities", "expected_cost_amount", (28, 10)),
        ("opportunities", "expected_net_value", (28, 10)),
        ("roi_records", "cost_amount", (28, 10)),
        ("roi_records", "gas_amount", (28, 10)),
        ("roi_records", "revenue_amount", (28, 10)),
    ]

    for table_name, column_name, expected in required:
        column = Base.metadata.tables[table_name].c[column_name]
        assert isinstance(column.type, DECIMAL)
        assert (column.type.precision, column.type.scale) == expected


def test_scan_observations_raw_scope_check_is_documented_in_metadata() -> None:
    table = Base.metadata.tables["scan_observations"]
    checks = {
        constraint.name: str(constraint.sqltext)
        for constraint in table.constraints
        if isinstance(constraint, CheckConstraint)
    }

    assert "ck_scan_obs_scope_owner" in checks
    assert "observation_scope" in checks["ck_scan_obs_scope_owner"]
    assert "raw" in checks["ck_scan_obs_scope_owner"]


def test_scan_observations_have_raw_deduplication_constraint() -> None:
    constraint = _unique_constraint("scan_observations", ("scan_run_id", "content_hash"))

    assert constraint.name == "uq_scan_obs_run_content_hash"


def test_evidence_items_can_reference_candidate_stage() -> None:
    candidate_id = Base.metadata.tables["evidence_items"].c["candidate_id"]

    assert candidate_id.nullable is True


def test_project_model_has_local_discovery_verification_fields() -> None:
    columns = Project.__table__.columns

    for name in [
        "verification_status",
        "freshness_status",
        "verified_at",
        "verification_method",
        "discovery_source_url",
        "tracking_decision",
        "verification_run_id",
        "verification_audit_id",
    ]:
        assert name in columns


def test_local_discovery_tables_have_idempotency_and_candidate_audit_fields() -> None:
    candidate_constraints = {constraint.name for constraint in ProjectCandidate.__table__.constraints}
    evidence_constraints = {constraint.name for constraint in EvidenceItem.__table__.constraints}
    analysis_columns = Analysis.__table__.columns

    assert "uq_project_candidates_fingerprint" in candidate_constraints
    assert "uq_evidence_project_content_hash" in evidence_constraints
    assert "candidate_id" in analysis_columns
    assert (
        _unique_constraint(
            "analyses",
            ("candidate_id", "scan_run_id", "analysis_type", "analyzer_version"),
        ).name
        == "uq_analyses_candidate_run_type_ver"
    )
