import asyncio
from datetime import UTC, datetime, timedelta
from typing import Protocol

from pydantic import BaseModel

from app.services.discovery_service import DiscoveryRunResult


class RunnableDiscoveryService(Protocol):
    def run_once(self) -> DiscoveryRunResult:
        ...


class DiscoverySchedulerStatus(BaseModel):
    enabled: bool
    running: bool
    interval_seconds: float
    initial_delay_seconds: float
    disabled_reason: str | None = None
    run_count: int
    last_started_at: datetime | None = None
    last_finished_at: datetime | None = None
    next_run_at: datetime | None = None
    last_result: DiscoveryRunResult | None = None
    last_error: str | None = None


class DiscoveryScheduler:
    def __init__(
        self,
        *,
        discovery_service: RunnableDiscoveryService,
        enabled: bool,
        interval_seconds: float,
        initial_delay_seconds: float,
        disabled_reason: str | None = None,
    ) -> None:
        self.discovery_service = discovery_service
        self.enabled = enabled
        self.interval_seconds = interval_seconds
        self.initial_delay_seconds = initial_delay_seconds
        self.disabled_reason = disabled_reason
        self.run_count = 0
        self.last_started_at: datetime | None = None
        self.last_finished_at: datetime | None = None
        self.next_run_at: datetime | None = None
        self.last_result: DiscoveryRunResult | None = None
        self.last_error: str | None = None
        self._task: asyncio.Task[None] | None = None
        self._lock = asyncio.Lock()

    async def start(self) -> None:
        if not self.enabled or self._task is not None:
            return
        self._task = asyncio.create_task(self._run_loop())

    async def stop(self) -> None:
        if self._task is None:
            return
        self._task.cancel()
        try:
            await self._task
        except asyncio.CancelledError:
            pass
        finally:
            self._task = None
            self.next_run_at = None

    async def run_now(self) -> DiscoveryRunResult | None:
        if self._lock.locked():
            return None
        async with self._lock:
            self.last_started_at = datetime.now(UTC)
            self.last_error = None
            try:
                result = self.discovery_service.run_once()
            except Exception as exc:
                self.last_error = exc.__class__.__name__
                self.last_finished_at = datetime.now(UTC)
                raise
            self.last_result = result
            self.run_count += 1
            self.last_finished_at = datetime.now(UTC)
            return result

    def status(self) -> DiscoverySchedulerStatus:
        return DiscoverySchedulerStatus(
            enabled=self.enabled,
            running=self._task is not None,
            interval_seconds=self.interval_seconds,
            initial_delay_seconds=self.initial_delay_seconds,
            disabled_reason=None if self.enabled else self.disabled_reason,
            run_count=self.run_count,
            last_started_at=self.last_started_at,
            last_finished_at=self.last_finished_at,
            next_run_at=self.next_run_at,
            last_result=self.last_result,
            last_error=self.last_error,
        )

    async def _run_loop(self) -> None:
        if self.initial_delay_seconds > 0:
            self.next_run_at = datetime.now(UTC) + timedelta(seconds=self.initial_delay_seconds)
            await asyncio.sleep(self.initial_delay_seconds)

        while True:
            await self.run_now()
            self.next_run_at = datetime.now(UTC) + timedelta(seconds=self.interval_seconds)
            await asyncio.sleep(self.interval_seconds)
