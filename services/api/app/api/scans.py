from fastapi import APIRouter, Depends

from app.services.scan_service import ScanRequest, ScanResponse, ScanService, scan_service


router = APIRouter(prefix="/api/scans", tags=["scans"])


def get_scan_service() -> ScanService:
    return scan_service


@router.post("/manual", response_model=ScanResponse)
def run_manual_scan(request: ScanRequest, service: ScanService = Depends(get_scan_service)) -> ScanResponse:
    return service.run_manual_scan(request)
