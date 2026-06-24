from typing import Protocol

from pydantic import BaseModel, Field

from app.workers.rate_limit import XRateLimiter


class BrowserSearchResult(BaseModel):
    text: str
    url: str
    author: str | None = None


class XBrowserSearchResponse(BaseModel):
    status: str
    results: list[BrowserSearchResult] = Field(default_factory=list)
    safe_log: str = ""


class CdpClient(Protocol):
    def get_version(self) -> dict:
        ...

    def has_x_login(self) -> bool:
        ...

    def current_page_text(self) -> str:
        ...

    def search_public_results(self, query: str, max_results: int) -> list[BrowserSearchResult]:
        ...


class XBrowserWorker:
    RISK_PATTERNS = ("captcha", "unusual activity", "verify you are human", "异常", "验证码", "账号存在风险")

    def __init__(self, *, cdp_client: CdpClient, rate_limiter: XRateLimiter) -> None:
        self.cdp_client = cdp_client
        self.rate_limiter = rate_limiter

    def search(self, *, query: str, scan_run_id: str) -> XBrowserSearchResponse:
        try:
            self.cdp_client.get_version()
        except Exception:
            return XBrowserSearchResponse(
                status="chrome_cdp_unavailable",
                safe_log=f"scan_run_id={scan_run_id} stop=chrome_cdp_unavailable",
            )

        decision = self.rate_limiter.can_search(pages_requested=1)
        if not decision.allowed:
            return XBrowserSearchResponse(status=decision.reason, safe_log=f"scan_run_id={scan_run_id} stop={decision.reason}")

        if not self.rate_limiter.acquire_lock(owner=scan_run_id):
            return XBrowserSearchResponse(status="x_global_lock_busy", safe_log=f"scan_run_id={scan_run_id} stop=x_global_lock_busy")

        try:
            if not self.cdp_client.has_x_login():
                self.rate_limiter.record_risk_block()
                return XBrowserSearchResponse(status="x_login_required", safe_log=f"scan_run_id={scan_run_id} stop=x_login_required")
            page_text = self.cdp_client.current_page_text().lower()
            if any(pattern in page_text for pattern in self.RISK_PATTERNS):
                self.rate_limiter.record_risk_block()
                return XBrowserSearchResponse(status="x_risk_blocked", safe_log=f"scan_run_id={scan_run_id} stop=x_risk_blocked")
            results = self.cdp_client.search_public_results(query, max_results=self.rate_limiter.policy.max_results_per_scan)
            self.rate_limiter.record_search()
            return XBrowserSearchResponse(
                status="completed",
                results=results,
                safe_log=f"scan_run_id={scan_run_id} public_results={len(results)} stop=completed",
            )
        finally:
            self.rate_limiter.release_lock(owner=scan_run_id)
