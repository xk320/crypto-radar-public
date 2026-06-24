from pathlib import Path

from app.workers.rate_limit import XAutomationPolicy, XRateLimiter
from app.workers.x_browser import BrowserSearchResult, XBrowserWorker
from app.workers.x_state_store import XAutomationStateStore


class FakeCdpClient:
    def __init__(self, *, available: bool = True, logged_in: bool = True, page_text: str = "normal") -> None:
        self.available = available
        self.logged_in = logged_in
        self.page_text = page_text
        self.actions: list[str] = []

    def get_version(self) -> dict:
        if not self.available:
            raise ConnectionError("CDP unavailable")
        return {"Browser": "Chrome"}

    def has_x_login(self) -> bool:
        self.actions.append("check_login")
        return self.logged_in

    def search_public_results(self, query: str, max_results: int) -> list[BrowserSearchResult]:
        self.actions.append("search_public_results")
        return [
            BrowserSearchResult(text=f"{query} public result", url="https://x.com/project/status/1", author="project")
        ][:max_results]

    def current_page_text(self) -> str:
        return self.page_text


def _worker(tmp_path: Path, client: FakeCdpClient) -> XBrowserWorker:
    limiter = XRateLimiter(
        store=XAutomationStateStore(tmp_path / "x-automation-state.json"),
        policy=XAutomationPolicy(),
        now=lambda: 1_000,
    )
    return XBrowserWorker(cdp_client=client, rate_limiter=limiter)


def test_cdp_unavailable_stops_without_login_flow(tmp_path: Path) -> None:
    client = FakeCdpClient(available=False)

    result = _worker(tmp_path, client).search(query="Monad", scan_run_id="scan-1")

    assert result.status == "chrome_cdp_unavailable"
    assert client.actions == []


def test_cdp_available_but_x_not_logged_in_returns_login_required(tmp_path: Path) -> None:
    client = FakeCdpClient(logged_in=False)
    worker = _worker(tmp_path, client)

    result = worker.search(query="Monad", scan_run_id="scan-1")

    assert result.status == "x_login_required"
    assert worker.rate_limiter.can_search(pages_requested=1).reason == "x_risk_cooldown"


def test_risk_page_blocks_and_sets_cooldown(tmp_path: Path) -> None:
    client = FakeCdpClient(page_text="captcha unusual activity verify you are human")
    worker = _worker(tmp_path, client)

    result = worker.search(query="Monad", scan_run_id="scan-1")

    assert result.status == "x_risk_blocked"
    assert worker.rate_limiter.can_search(pages_requested=1).reason == "x_risk_cooldown"


def test_normal_search_reads_only_public_result_text_and_links(tmp_path: Path) -> None:
    client = FakeCdpClient()

    result = _worker(tmp_path, client).search(query="Monad", scan_run_id="scan-1")

    assert result.status == "completed"
    assert result.results[0].text == "Monad public result"
    assert result.results[0].url == "https://x.com/project/status/1"
    assert not any(secret in result.safe_log.lower() for secret in ["cookie", "localstorage", "dm", "private message"])
    assert not any(action in client.actions for action in ["like", "follow", "repost", "reply", "dm"])
