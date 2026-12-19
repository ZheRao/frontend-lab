# app/forecast/inputs/debt_schedule/router.py

from fastapi import APIRouter, status, HTTPException, Depends

from app.forecast.inputs.debt_schedule.schemas import (
    DebtScheduleResponse, DebtSchedulePostRequest, DebtSchedulePatchRequest
)

from app.forecast.inputs.debt_schedule.service import (
    list_debt_schedules, post_debt_schedule, patch_debt_schedule, delete_debt_schedule
)

from app.conventions import OutcomeKind, BackendKeys
import app.config as config
from app.identity import current_user


OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

ERROR_DETAIL = {
    OutcomeKind.DATABASE_BUSY: {
        "code": "SERVICE_BUSY",
        "message": "The backend is currently unavailable, please try again in a few seconds."
    },
    OutcomeKind.INVALID_VALUE: {
        "code": "INVALID_VALUE",
        "message": (
            "Scheduled payments must have positive amounts. "
            "Months must be unique and between 1 and 12. "
            "Principal outstanding must be non-negative, "
            "and interest_included must be True or False. "
            "At least one scheduled payment is required "
            "when interest is included."
        )
    },
    OutcomeKind.INVALID_REFERENCE: {
        "code": "INVALID_REFERENCE",
        "message": "Loans must be assigned to sources being one of land, equipment, or capital lease; referenced clients, forecast year must exist."
    },
    OutcomeKind.INVALID_NAME: {
        "code": "INVALID_NAME",
        "message": "Loans must have non empty names."
    },
    OutcomeKind.INVALID_PERC: {
        "code": "INVALID_PERC",
        "message": "Loans must have interest rates between 0 and 100."
    },
    OutcomeKind.NOT_FOUND: {
        "code": "NOT_FOUND",
        "message": "The loan under the current client and forecast year selection doesn't exist."
    },
    OutcomeKind.DUPLICATED: {
        "code": "DUPLICATED",
        "message": "The loan payments for the client and loan has already been assigned."
    },
    OutcomeKind.DIFF_PAIRED_ARRAY_LEN: {
        "code": "DIFF_PAIRED_ARRAY_LEN",
        "message": (
            "Payment months and amounts must have "
            "the same number of elements."
        )
    },
}

router = APIRouter(prefix="/debt-schedules", tags=["debt-schedules"])

@router.get("/{client_id}/{forecast_year}", status_code=status.HTTP_200_OK, response_model=DebtScheduleResponse)
def get_debt_schedule(client_id: int, forecast_year: int):
    result = list_debt_schedules(config.DB_PATH, client_id, forecast_year)
    if result[OUTCOME] == OutcomeKind.REFRESHED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("Unable to fetch debt schedule and payments.")

@router.post("", status_code=status.HTTP_201_CREATED, response_model=DebtScheduleResponse)
def create_debt_schedule(payload: DebtSchedulePostRequest, user: str=Depends(current_user)):
    result = post_debt_schedule(
        config.DB_PATH, payload.client_id, payload.forecast_year, payload.source_id, 
        payload.loan_name, payload.memo, payload.principal_outstanding, payload.interest_rate,
        payload.interest_included, user, payload.month_ids, payload.amounts
    )
    if result[OUTCOME] == OutcomeKind.CREATED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DIFF_PAIRED_ARRAY_LEN:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.DIFF_PAIRED_ARRAY_LEN]
        )
    elif result[OUTCOME] == OutcomeKind.INVALID_VALUE:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.INVALID_VALUE]
        )
    elif result[OUTCOME] == OutcomeKind.INVALID_PERC:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.INVALID_PERC]
        )
    elif result[OUTCOME] == OutcomeKind.INVALID_REFERENCE:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.INVALID_REFERENCE]
        )
    elif result[OUTCOME] == OutcomeKind.INVALID_NAME:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.INVALID_NAME]
        )
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    elif result[OUTCOME] == OutcomeKind.DUPLICATED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=ERROR_DETAIL[OutcomeKind.DUPLICATED]
        )
    raise RuntimeError("Unable to create the debt schedule.")


@router.patch("/{client_id}/{forecast_year}/{loan_id}", status_code=status.HTTP_200_OK, response_model=DebtScheduleResponse)
def update_debt_schedule(client_id: int, forecast_year: int, loan_id: int, payload: DebtSchedulePatchRequest, user: str=Depends(current_user)):
    result = patch_debt_schedule(
        config.DB_PATH, client_id, forecast_year, loan_id, payload.source_id,
        payload.loan_name, payload.memo, payload.principal_outstanding, payload.interest_rate,
        payload.interest_included, user, payload.month_ids, payload.amounts
    )
    if result[OUTCOME] == OutcomeKind.UPDATED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DIFF_PAIRED_ARRAY_LEN:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.DIFF_PAIRED_ARRAY_LEN]
        )
    elif result[OUTCOME] == OutcomeKind.INVALID_VALUE:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.INVALID_VALUE]
        )
    elif result[OUTCOME] == OutcomeKind.INVALID_PERC:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.INVALID_PERC]
        )
    elif result[OUTCOME] == OutcomeKind.INVALID_REFERENCE:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.INVALID_REFERENCE]
        )
    elif result[OUTCOME] == OutcomeKind.INVALID_NAME:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.INVALID_NAME]
        )
    elif result[OUTCOME] == OutcomeKind.NOT_FOUND:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=ERROR_DETAIL[OutcomeKind.NOT_FOUND]
        )
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("Unable to update the debt schedule.")

@router.delete("/{client_id}/{forecast_year}/{loan_id}", status_code=status.HTTP_200_OK, response_model=DebtScheduleResponse)
def remove_debt_schedule(client_id: int, forecast_year: int, loan_id: int):
    result = delete_debt_schedule(config.DB_PATH, client_id, forecast_year, loan_id)
    if result[OUTCOME] == OutcomeKind.DELETED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.NOT_FOUND:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=ERROR_DETAIL[OutcomeKind.NOT_FOUND]
        )
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("Unable to delete the debt schedule.")