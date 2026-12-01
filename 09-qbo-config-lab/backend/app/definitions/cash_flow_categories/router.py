# app/definitions/cash_flow_categories/router.py

from fastapi import APIRouter, status, HTTPException

from app.definitions.cash_flow_categories.schemas import CashFlowCategoryData
from app.definitions.cash_flow_categories.service import list_cash_flow_categories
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

router = APIRouter(prefix="/cash-flow-categories", tags=["cash-flow-categories"])

@router.get("", status_code=status.HTTP_200_OK, response_model=list[CashFlowCategoryData])
def get_cash_flow_categories():
    result = list_cash_flow_categories(config.DB_PATH)
    if result[OUTCOME] == OutcomeKind.REFRESHED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("failed to fetch cash flow categories.")