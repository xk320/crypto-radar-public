from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.schemas.project import ScoreListResponse
from app.services.project_service import ProjectService, SqlAlchemyProjectReader


router = APIRouter(prefix="/api/projects", tags=["analyses"])


def get_analysis_project_service(db: Session = Depends(get_db)) -> ProjectService:
    return ProjectService(reader=SqlAlchemyProjectReader(db))


@router.get("/{slug}/analysis", response_model=ScoreListResponse)
def get_project_analysis(
    slug: str,
    service: ProjectService = Depends(get_analysis_project_service),
) -> ScoreListResponse:
    items = service.list_scores(slug)
    if items is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return ScoreListResponse(items=items, total=len(items))
