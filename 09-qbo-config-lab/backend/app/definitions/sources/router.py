# app/definitions/sources/router.py

from fastapi import APIRouter, status, HTTPException

from app.definitions.sources.schemas import SourceData
from app.definitions.sources.service import list_sources
from app.conventions import BackendKeys, OutcomeKind
import app.config as config

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

ERROR_DETAIL = {
    OutcomeKind.DATABASE_BUSY: {
        "code": "SERVICE_BUSY",
        "message": "The backend is currently unavailable, please try again in a few seconds."
    }
}

router = APIRouter(prefix="/sources", tags=["sources"])

@router.get("", status_code=status.HTTP_200_OK, response_model=list[SourceData])
def get_sources():
    result = list_sources(config.DB_PATH)
    if result[OUTCOME] == OutcomeKind.REFRESHED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("failed to fetch sources.")