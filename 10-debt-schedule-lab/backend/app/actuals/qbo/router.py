# app/actuals/qbo/router.py

from fastapi import APIRouter, status, HTTPException, Depends

router = APIRouter(prefix="/qbo", tags=["qbo"])

from app.actuals.qbo.service import list_qbo_actuals, insert_qbo_actual
from app.conventions import OutcomeKind, BackendKeys
from app.actuals.qbo.schemas import QBOActualData, QBOActualCreateRequest
import app.config as config
from app.identity import current_user

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT 

ERROR_DETAIL = {
    OutcomeKind.DATABASE_BUSY: {
        "code": "SERVICE_BUSY",
        "message": "The backend is currently unavailable, please try again in a few seconds."
    },
    OutcomeKind.INVALID_REFERENCE: {
        "code": "INVALID_REFERENCE",
        "message": "The client or source does not exist."
    }
}

@router.get("/{client_id}/{fiscal_year}", status_code=status.HTTP_200_OK, response_model=list[QBOActualData])
def get_qbo_actual(client_id: int, fiscal_year: int):
    result = list_qbo_actuals(config.DB_PATH, client_id, fiscal_year)
    if result[OUTCOME] == OutcomeKind.REFRESHED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("failed to fetch qbo actual data.")

@router.post("", status_code=status.HTTP_201_CREATED, response_model=QBOActualData)
def add_qbo_actual(payload: QBOActualCreateRequest, user: str = Depends(current_user)):
    result = insert_qbo_actual(
        config.DB_PATH,
        payload.client_id,
        payload.fiscal_year,
        payload.source_id,
        payload.value,
        user,
        payload.memo
    )
    if result[OUTCOME] == OutcomeKind.CREATED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.INVALID_REFERENCE:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.INVALID_REFERENCE]
        )
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("Unrecognized business outcome.")