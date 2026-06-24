from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api import analyses, discovery, opportunities, projects, roi, scans
from app.core.config import settings
from app.services.runtime import discovery_scheduler


@asynccontextmanager
async def lifespan(app: FastAPI):
    await discovery_scheduler.start()
    try:
        yield
    finally:
        await discovery_scheduler.stop()


app = FastAPI(title=settings.service_name, lifespan=lifespan)
app.include_router(projects.router)
app.include_router(opportunities.router)
app.include_router(roi.router)
app.include_router(analyses.router)
app.include_router(scans.router)
app.include_router(discovery.router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": settings.service_name}
