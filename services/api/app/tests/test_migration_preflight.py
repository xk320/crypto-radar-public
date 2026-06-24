import importlib.util
from pathlib import Path


def _load_migration():
    path = (
        Path(__file__).resolve().parents[1]
        / "migrations/versions/0002_local_discovery_verification_fields.py"
    )
    spec = importlib.util.spec_from_file_location("migration_0002", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class FakeResult:
    def __init__(self, value: int) -> None:
        self.value = value

    def scalar(self) -> int:
        return self.value


class FakeConnection:
    def __init__(self, values: list[int]) -> None:
        self.values = values
        self.executed: list[str] = []

    def execute(self, statement):
        self.executed.append(str(statement))
        return FakeResult(self.values.pop(0))


def test_migration_preflight_rejects_duplicate_existing_rows() -> None:
    migration = _load_migration()
    connection = FakeConnection([1, 0, 0])

    try:
        migration.assert_no_duplicate_rows(connection)
    except RuntimeError as exc:
        assert "project_candidates.candidate_fingerprint" in str(exc)
    else:
        raise AssertionError("duplicate rows must block migration")


def test_migration_preflight_passes_when_unique_targets_are_clean() -> None:
    migration = _load_migration()
    connection = FakeConnection([0, 0])

    migration.assert_no_duplicate_rows(connection)

    assert len(connection.executed) == 2
