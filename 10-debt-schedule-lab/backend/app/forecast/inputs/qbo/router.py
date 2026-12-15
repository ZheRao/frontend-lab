# app/forecast/inputs/qbo/router.py

from fastapi import APIRouter, status, HTTPException, Depends

from app.forecast.inputs.qbo.schemas import QBOConfigCreateRequest, QBOConfigData, QBOBatchInit
from app.forecast.inputs.qbo.service import list_config, insert_config
from app.forecast.inputs.qbo.service_init import batch_init
from app.conventions import BackendKeys, OutcomeKind
from app.identity import current_user

import app.config as config

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT
VIOLATION = BackendKeys.VIOLATION_DETAIL

ERROR_DETAIL = {
    OutcomeKind.DATABASE_BUSY: {
        "code": "SERVICE_BUSY",
        "message": "The backend is currently unavailable, please try again in a few seconds."
    },
    OutcomeKind.INVALID_PERC: {
        "code": "INVALID_PERC",
        "message": "The percentage input cannot be negative."
    },
    OutcomeKind.INVALID_REFERENCE: {
        "code": "INVALID_REFERENCE",
        "message": "The client, forecast year, revision, or source does not exist."
    },
    OutcomeKind.EXCLUSIVITY_VIOLATION: {
        "code": "EXCLUSIVITY_VIOLATION",
        "message": "There can only be derived value mode (through percentage change), or fixed mode (through current value), not neither nor both."
    }
}

router = APIRouter(prefix="/qbo", tags=["qbo"])

@router.get("/configurations/{client_id}/{forecast_year}", status_code=status.HTTP_200_OK, response_model=list[QBOConfigData])
def get_config(client_id: int, forecast_year: int):
    result = list_config(config.DB_PATH, client_id=client_id, forecast_year=forecast_year)
    if result[OUTCOME] == OutcomeKind.REFRESHED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("refresh qbo configuration failed in the backend.")


@router.post("/configurations", status_code=status.HTTP_201_CREATED, response_model=QBOConfigData)
def add_config(payload: QBOConfigCreateRequest, user: str = Depends(current_user)):
    result = insert_config(
        config.DB_PATH,
        payload.client_id,
        payload.forecast_year,
        payload.source_id,
        payload.revision_id,
        payload.perc_change,
        payload.current_value,
        user,
        payload.memo
    )
    if result[OUTCOME] == OutcomeKind.CREATED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    elif result[OUTCOME] == OutcomeKind.INVALID_REFERENCE:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.INVALID_REFERENCE]
        )
    elif result[OUTCOME] == OutcomeKind.EXCLUSIVITY_VIOLATION:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.EXCLUSIVITY_VIOLATION]
        )
    elif result[OUTCOME] == OutcomeKind.INVALID_PERC:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=ERROR_DETAIL[OutcomeKind.INVALID_PERC]
        )
    raise RuntimeError("Unrecognized business outcome")

@router.post("/init-sources", status_code=status.HTTP_201_CREATED)
def init_sources(payload: QBOBatchInit, user: str = Depends(current_user)):
    result = batch_init(config.DB_PATH,
                        payload.client_id,
                        payload.forecast_year,
                        payload.source_ids,
                        user)
    if result[OUTCOME] == OutcomeKind.CREATED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.EXCLUSIVITY_VIOLATION:
        violation = result[VIOLATION]
        if "qbo_actual" in violation:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail = {
                    "code": "EXCLUSIVITY_VIOLATION",
                    "message": f"Batch initialization failed because the following QBO actuals are already configured: {violation['qbo_actual']}"
                }
            )
        elif "qbo_config" in violation:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail = {
                    "code": "EXCLUSIVITY_VIOLATION",
                    "message": f"Batch initialization failed because the following QBO configurations are already configured: {violation['qbo_config']}"
                }
            )
        elif "monthly_allocation" in violation:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail = {
                    "code": "EXCLUSIVITY_VIOLATION",
                    "message": f"Batch initialization failed because the following source has monthly allocations: {violation['monthly_allocation']}"
                }
            )
    elif result[OUTCOME] == OutcomeKind.EMPTY_INPUT:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "EMPTY_INPUT",
                "message": "Select at least one source to initialize."
            }
        )
    elif result[OUTCOME] == OutcomeKind.DUPLICATED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "DUPLICATED_SOURCE",
                "message": "The initialization request contains duplicate or already configured sources."
            }
        )
    elif result[OUTCOME] == OutcomeKind.INVALID_REFERENCE:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "INVALID_REFERENCE",
                "message": "The client, forecast year, source, or initialization revision does not exist."
            }
        )
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "SERVICE_BUSY",
                "message": "The database is currently busy. Please try again."
            }
        )
    raise RuntimeError(
        "Unknown outcome for QBO batch source initialization."
    )