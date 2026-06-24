from pathlib import Path

from app.workers.rate_limit import XAutomationPolicy, XRateLimiter
from app.workers.x_state_store import XAutomationStateStore


def test_default_x_policy_matches_safety_budget() -> None:
    policy = XAutomationPolicy()

    assert policy.min_interval_seconds == 90
    assert policy.max_results_per_scan == 10
    assert policy.max_pages_per_scan == 1
    assert policy.max_searches_per_hour == 6
    assert policy.max_searches_per_day == 30
    assert policy.risk_cooldown_seconds == 12 * 60 * 60


def test_rate_limit_state_persists_between_instances(tmp_path: Path) -> None:
    state_path = tmp_path / "x-automation-state.json"
    limiter = XRateLimiter(store=XAutomationStateStore(state_path), policy=XAutomationPolicy(), now=lambda: 1_000)

    assert limiter.can_search(pages_requested=1).allowed is True
    limiter.record_search()

    reloaded = XRateLimiter(store=XAutomationStateStore(state_path), policy=XAutomationPolicy(), now=lambda: 1_030)
    decision = reloaded.can_search(pages_requested=1)

    assert decision.allowed is False
    assert decision.reason == "x_min_interval"


def test_rate_limit_enforces_hour_day_and_page_budgets(tmp_path: Path) -> None:
    state_path = tmp_path / "x-automation-state.json"
    limiter = XRateLimiter(store=XAutomationStateStore(state_path), policy=XAutomationPolicy(), now=lambda: 10_000)

    assert limiter.can_search(pages_requested=2).reason == "x_too_many_pages"
    for index in range(6):
        limiter = XRateLimiter(store=XAutomationStateStore(state_path), policy=XAutomationPolicy(), now=lambda index=index: 10_000 + index * 100)
        assert limiter.can_search(pages_requested=1).allowed is True
        limiter.record_search()

    limiter = XRateLimiter(store=XAutomationStateStore(state_path), policy=XAutomationPolicy(), now=lambda: 10_000 + 601)
    assert limiter.can_search(pages_requested=1).reason == "x_hour_budget"

    day_state_path = tmp_path / "x-automation-day-state.json"
    for index in range(30):
        day_limiter = XRateLimiter(
            store=XAutomationStateStore(day_state_path),
            policy=XAutomationPolicy(),
            now=lambda index=index: 20_000 + index * 2_900,
        )
        assert day_limiter.can_search(pages_requested=1).allowed is True
        day_limiter.record_search()

    day_limiter = XRateLimiter(store=XAutomationStateStore(day_state_path), policy=XAutomationPolicy(), now=lambda: 20_000 + 29 * 2_900 + 100)
    assert day_limiter.can_search(pages_requested=1).reason == "x_day_budget"


def test_global_lock_and_risk_cooldown_are_persisted(tmp_path: Path) -> None:
    state_path = tmp_path / "x-automation-state.json"
    first = XRateLimiter(store=XAutomationStateStore(state_path), policy=XAutomationPolicy(), now=lambda: 1_000)
    second = XRateLimiter(store=XAutomationStateStore(state_path), policy=XAutomationPolicy(), now=lambda: 1_001)

    assert first.acquire_lock(owner="scan-1") is True
    assert second.acquire_lock(owner="scan-2") is False
    first.record_risk_block()

    cooled = XRateLimiter(store=XAutomationStateStore(state_path), policy=XAutomationPolicy(), now=lambda: 1_000 + 60)
    assert cooled.can_search(pages_requested=1).reason == "x_risk_cooldown"
