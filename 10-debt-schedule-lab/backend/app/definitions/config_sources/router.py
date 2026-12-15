# app/definitions/config_sources/router.py

from fastapi import APIRouter, status, HTTPException

from app.definitions.config_sources.schemas import ConfigSourceData
from app.definitions.config_sources.service import list_config_sources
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

router = APIRouter(prefix="/config-sources", tags=["config-sources"])

@router.get("", status_code=status.HTTP_200_OK, response_model=list[ConfigSourceData])
def get_config_sources():
    result = list_config_sources(config.DB_PATH)
    if result[OUTCOME] == OutcomeKind.REFRESHED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("failed to fetch config sources.")