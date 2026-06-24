from app.core.config import settings
from app.services.discovery_scheduler import DiscoveryScheduler
from app.services.discovery_service import discovery_service


discovery_scheduler = DiscoveryScheduler(
    discovery_service=discovery_service,
    enabled=False,
    interval_seconds=settings.discovery_interval_seconds,
    initial_delay_seconds=settings.discovery_initial_delay_seconds,
    disabled_reason="server-side discovery disabled; local automation owns collection",
)
