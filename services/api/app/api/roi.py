from typing import Annotated

from fastapi import APIRouter, Query

from app.schemas.opportunity import RoiListResponse
from app.services.project_service import project_service


router = APIRouter(prefix="/api/roi", tags=["roi"])

Page = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=100)]


@router.get("", response_model=RoiListResponse)
def list_roi(page: Page = 1, page_size: PageSize = 20) -> RoiListResponse:
    items, total = project_service.list_roi_records(page=page, page_size=page_size)
    return RoiListResponse(items=items, page=page, page_size=page_size, total=total)
