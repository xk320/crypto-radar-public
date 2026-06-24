import pytest

from app.services.discovery_service import discovery_repository
from app.services.scan_service import scan_repository


@pytest.fixture(autouse=True)
def clear_scan_repository():
    scan_repository.clear()
    discovery_repository.clear()
    yield
    scan_repository.clear()
    discovery_repository.clear()
