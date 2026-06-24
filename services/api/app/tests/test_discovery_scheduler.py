import asyncio
import importlib

from app.core.config import settings
from app.services import runtime
from app.services.discovery_scheduler import DiscoveryScheduler
from app.services.discovery_service import DiscoveryRunResult


class CountingDiscoveryService:
    def __init__(self) -> None:
        self.calls = 0

    def run_once(self) -> DiscoveryRunResult:
        self.calls += 1
        return DiscoveryRunResult(discovered_count=0, accepted_count=0, rejected_count=0, decisions=[])


def test_scheduler_runs_discovery_automatically_on_interval() -> None:
    async def run_check() -> None:
        service = CountingDiscoveryService()
        scheduler = DiscoveryScheduler(
            discovery_service=service,
            enabled=True,
            interval_seconds=0.02,
            initial_delay_seconds=0,
        )

        await scheduler.start()
        await asyncio.sleep(0.07)
        await scheduler.stop()

        assert service.calls >= 2
        assert scheduler.status().run_count >= 2
        assert scheduler.status().last_result is not None

    asyncio.run(run_check())


def test_disabled_scheduler_does_not_run_discovery() -> None:
    async def run_check() -> None:
        service = CountingDiscoveryService()
        scheduler = DiscoveryScheduler(
            discovery_service=service,
            enabled=False,
            interval_seconds=0.01,
            initial_delay_seconds=0,
        )

        await scheduler.start()
        await asyncio.sleep(0.03)
        await scheduler.stop()

        assert service.calls == 0
        assert scheduler.status().enabled is False
        assert scheduler.status().running is False

    asyncio.run(run_check())


def test_scheduler_status_reports_disabled_reason() -> None:
    service = CountingDiscoveryService()
    scheduler = DiscoveryScheduler(
        discovery_service=service,
        enabled=False,
        interval_seconds=7200,
        initial_delay_seconds=0,
        disabled_reason="server-side discovery disabled; local automation owns collection",
    )

    status = scheduler.status()

    assert status.enabled is False
    assert status.disabled_reason == "server-side discovery disabled; local automation owns collection"


def test_runtime_scheduler_is_hard_disabled_even_if_env_enables_server_discovery(monkeypatch) -> None:
    monkeypatch.setattr(settings, "discovery_auto_enabled", True)
    reloaded = importlib.reload(runtime)
    try:
        assert reloaded.discovery_scheduler.enabled is False
        assert reloaded.discovery_scheduler.status().disabled_reason == "server-side discovery disabled; local automation owns collection"
    finally:
        monkeypatch.setattr(settings, "discovery_auto_enabled", False)
        importlib.reload(runtime)
