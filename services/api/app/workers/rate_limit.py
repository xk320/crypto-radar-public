from collections.abc import Callable
from dataclasses import dataclass
import fcntl
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from pydantic import BaseModel

from app.workers.x_state_store import XAutomationStateStore


@dataclass(frozen=True)
class XAutomationPolicy:
    min_interval_seconds: int = 90
    max_results_per_scan: int = 10
    max_pages_per_scan: int = 1
    max_searches_per_hour: int = 6
    max_searches_per_day: int = 30
    risk_cooldown_seconds: int = 12 * 60 * 60


class RateLimitDecision(BaseModel):
    allowed: bool
    reason: str = "ok"


class XRateLimiter:
    def __init__(self, *, store: XAutomationStateStore, policy: XAutomationPolicy, now: Callable[[], int | float]) -> None:
        self.store = store
        self.policy = policy
        self.now = now

    def can_search(self, *, pages_requested: int) -> RateLimitDecision:
        state = self.store.load()
        current = int(self.now())
        if pages_requested > self.policy.max_pages_per_scan:
            return RateLimitDecision(allowed=False, reason="x_too_many_pages")
        risk_blocked_until = state.get("risk_blocked_until")
        if risk_blocked_until and current < int(risk_blocked_until):
            return RateLimitDecision(allowed=False, reason="x_risk_cooldown")

        timestamps = [int(item) for item in state.get("search_timestamps", [])]
        if timestamps and current - max(timestamps) < self.policy.min_interval_seconds:
            return RateLimitDecision(allowed=False, reason="x_min_interval")
        if len([item for item in timestamps if current - item < 3600]) >= self.policy.max_searches_per_hour:
            return RateLimitDecision(allowed=False, reason="x_hour_budget")
        if len([item for item in timestamps if current - item < 24 * 3600]) >= self.policy.max_searches_per_day:
            return RateLimitDecision(allowed=False, reason="x_day_budget")
        return RateLimitDecision(allowed=True)

    def record_search(self) -> None:
        state = self.store.load()
        timestamps = [int(item) for item in state.get("search_timestamps", [])]
        timestamps.append(int(self.now()))
        state["search_timestamps"] = timestamps[-self.policy.max_searches_per_day :]
        self.store.save(state)

    def acquire_lock(self, *, owner: str) -> bool:
        with self._state_lock():
            state = self.store.load()
            if state.get("lock_owner"):
                return False
            state["lock_owner"] = owner
            self.store.save(state)
            return True

    def release_lock(self, *, owner: str) -> None:
        with self._state_lock():
            state = self.store.load()
            if state.get("lock_owner") == owner:
                state["lock_owner"] = None
                self.store.save(state)

    def record_risk_block(self) -> None:
        state = self.store.load()
        state["risk_blocked_until"] = int(self.now()) + self.policy.risk_cooldown_seconds
        self.store.save(state)

    @contextmanager
    def _state_lock(self) -> Iterator[None]:
        lock_path = Path(f"{self.store.path}.lock")
        lock_path.parent.mkdir(parents=True, exist_ok=True)
        with lock_path.open("w", encoding="utf-8") as lock_file:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
