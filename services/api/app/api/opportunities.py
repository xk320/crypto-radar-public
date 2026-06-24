from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.schemas.opportunity import OpportunityListResponse
from app.services.project_service import ProjectService, SqlAlchemyProjectReader


router = APIRouter(prefix="/api/opportunities", tags=["opportunities"])

Page = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=100)]


def get_opportunity_project_service(db: Session = Depends(get_db)) -> ProjectService:
    return ProjectService(reader=SqlAlchemyProjectReader(db))


@router.get("", response_model=OpportunityListResponse)
def list_opportunities(
    opportunity_type: str | None = None,
    page: Page = 1,
    page_size: PageSize = 20,
    service: ProjectService = Depends(get_opportunity_project_service),
) -> OpportunityListResponse:
    items, total = service.list_opportunities(
        opportunity_type=opportunity_type,
        page=page,
        page_size=page_size,
    )
    return OpportunityListResponse(items=items, page=page, page_size=page_size, total=total)
