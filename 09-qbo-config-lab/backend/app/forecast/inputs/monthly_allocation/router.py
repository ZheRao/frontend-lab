# app/forecast/inputs/monthly_allocation/router.py


# patch is skipped because in initial release, no individual modification
#   select and save any mode would erase the previous records and re-write the new records
#   even when in manual mode, user change on percentage and click save, all historical records deleted, new batch inserted
#   not elegant I know, but it's fast and reliable
#   similarly, delete endpoints would not be called directly at this stage

from fastapi import APIRouter, status, Depends, HTTPException

from app.forecast.inputs.monthly_allocation.service import list_monthly_allocation, insert_monthly_allocation, replace_monthly_allocation
from app.forecast.inputs.monthly_allocation.schemas import (MonthlyAllocationData, MonthlyAllocationCreateRequest, MonthlyAllocationUpdateRequest, 
                                                            MonthlyAllocationCropCoverage, MonthlyAllocationCrop, MonthlyAllocationCropCreateSingle,
                                                            MonthlyAllocationCropCreateBatch)
from app.forecast.inputs.monthly_allocation.service_with_crop import list_allocation_coverage, list_allocation_crop, put_monthly_allocation_crop, put_monthly_allocation_crops

from app.conventions import BackendKeys, OutcomeKind
import app.config as config
from app.identity import current_user

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

router = APIRouter(prefix="/monthly-allocations", tags=["monthly-allocations"])

ERROR_DETAIL = {
    OutcomeKind.DATABASE_BUSY: {
        "code": "SERVICE_BUSY",
        "message": "The backend is currently unavailable, please try again in a few seconds."
    },
    OutcomeKind.INVALID_PERC: {
        "code": "INVALID_PERC",
        "message": "The percentage input must be between 0 and 100 (but non zero)."
    },
    OutcomeKind.INVALID_VALUE: {
        "code": "INVALID_VALUE",
        "message": "Provide at least one month; months must be unique and between 1 and 12."
    },
    OutcomeKind.INVALID_REFERENCE: {
        "code": "INVALID_REFERENCE",
        "message": "The client, forecast year, source, or crop does not exist."
    },
    OutcomeKind.DIFF_PAIRED_ARRAY_LEN: {
        "code": "DIFF_PAIRED_ARRAY_LEN",
        "message": "Supplied percentage array and month array must have the same length."
    },
    OutcomeKind.NOT_FOUND: {
        "code": "NOT_FOUND",
        "message": "The desired monthly allocation for client & forecast year & source does not exist."
    },
    OutcomeKind.REFERENCED: {
        "code": "ALLOCATION_REFERENCED",
        "message": "The current monthly allocation for client & forecast year is referenced by other sources, and cannot be deleted."
    },
    OutcomeKind.DUPLICATED: {
        "code": "DUPLICATED_ALLOCATION",
        "message": "The current monthly allocation for client & forecast year already exists."
    }
}

# /crop-coverage/1/2026 - 3 segments, clash with /{client_id}/{forecast_year}/{source_id}, so move it above to make it work
@router.get("/crop-coverage/{client_id}/{forecast_year}", status_code=status.HTTP_200_OK, response_model=list[MonthlyAllocationCropCoverage])
def get_monthly_allocation_crop_coverage(client_id:int, forecast_year:int):
    result = list_allocation_coverage(config.DB_PATH, client_id, forecast_year)
    if result[OUTCOME] == OutcomeKind.REFRESHED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("failed to fetch crop coverage for monthly allocation.")

@router.get("/{client_id}/{forecast_year}/{source_id}", status_code=status.HTTP_200_OK, response_model=list[MonthlyAllocationData])
def get_monthly_allocation(client_id:int, forecast_year:int, source_id:int):
    result = list_monthly_allocation(config.DB_PATH,client_id,forecast_year,source_id)
    if result[OUTCOME] == OutcomeKind.REFRESHED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("failed to refresh monthly allocation.")

# @router.delete("/{client_id}/{forecast_year}/{source_id}", status_code=status.HTTP_204_NO_CONTENT)
# def delete_monthly_allocation(client_id:int, forecast_year:int, source_id:int):
#     result = remove_monthly_allocation(config.DB_PATH, client_id,forecast_year,source_id)
#     if result[OUTCOME] == OutcomeKind.DELETED:
#         return 
#     elif result[OUTCOME] == OutcomeKind.NOT_FOUND:
#         raise HTTPException(
#             status_code=status.HTTP_404_NOT_FOUND,
#             detail=ERROR_DETAIL[OutcomeKind.NOT_FOUND]
#         )
#     elif result[OUTCOME] == OutcomeKind.REFERENCED:
#         raise HTTPException(
#             status_code=status.HTTP_409_CONFLICT,
#             detail=ERROR_DETAIL[OutcomeKind.REFERENCED]
#         )
#     elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
#         raise HTTPException(
#             status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
#             detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
#         )
#     raise RuntimeError("Unknown business outcome for monthly allocation deletion.")


@router.post("", status_code=status.HTTP_201_CREATED, response_model=list[MonthlyAllocationData])
def add_monthly_allocation(payload: MonthlyAllocationCreateRequest, user: str=Depends(current_user)):
    # frontend will pack months and percentages in arrays
    result = insert_monthly_allocation(
        config.DB_PATH,
        payload.client_id,
        payload.forecast_year,
        payload.source_id,
        payload.month_ids,
        payload.percs,
        user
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
    elif result[OUTCOME] == OutcomeKind.DUPLICATED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=ERROR_DETAIL[OutcomeKind.DUPLICATED]
        )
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
    raise RuntimeError("Unknown outcome for inserting monthly allocation.")

@router.put(
    "/{client_id}/{forecast_year}/{source_id}",
    status_code=status.HTTP_200_OK,
    response_model=list[MonthlyAllocationData]
)
def update_monthly_allocation(
    client_id: int,
    forecast_year: int,
    source_id: int,
    payload: MonthlyAllocationUpdateRequest,
    user: str = Depends(current_user)
):
    result = replace_monthly_allocation(
        config.DB_PATH,
        client_id,
        forecast_year,
        source_id,
        payload.month_ids,
        payload.percs,
        user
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

    elif result[OUTCOME] == OutcomeKind.DUPLICATED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=ERROR_DETAIL[OutcomeKind.DUPLICATED]
        )

    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )

    raise RuntimeError(
        "Unrecognized business outcome for monthly allocation replacement."
    )

@router.get("/crop/{client_id}/{forecast_year}/{crop_id}", status_code=status.HTTP_200_OK, response_model=list[MonthlyAllocationCrop])
def get_monthly_allocation_crop(client_id:int, forecast_year:int, crop_id:int):
    result = list_allocation_crop(config.DB_PATH, client_id, forecast_year, crop_id)
    if result[OUTCOME] == OutcomeKind.REFRESHED:
        return result[RESULT]
    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )
    raise RuntimeError("failed to fetch crop-specified monthly allocation for Crop Plan sources.")

@router.put("/crop", status_code=status.HTTP_200_OK)
def update_monthly_allocation_crop(payload: MonthlyAllocationCropCreateSingle, user: str = Depends(current_user)):
    result = put_monthly_allocation_crop(
        config.DB_PATH,
        payload.client_id,
        payload.forecast_year,
        payload.source_id,
        payload.crop_id,
        payload.month_ids,
        payload.percs,
        user
    )
    if result[OUTCOME] == OutcomeKind.UPDATED:
        return 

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

    elif result[OUTCOME] == OutcomeKind.DUPLICATED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=ERROR_DETAIL[OutcomeKind.DUPLICATED]
        )

    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )

    raise RuntimeError(
        "Unrecognized business outcome for crop-plan monthly allocation replacement."
    )

@router.put("/crop/all", status_code=status.HTTP_200_OK)
def update_monthly_allocation_crops(payload: MonthlyAllocationCropCreateBatch, user: str = Depends(current_user)):
    result = put_monthly_allocation_crops(
        config.DB_PATH,
        payload.client_id,
        payload.forecast_year,
        payload.source_id,
        payload.crop_ids,
        payload.month_ids,
        payload.percs,
        user
    )
    if result[OUTCOME] == OutcomeKind.UPDATED:
        return 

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

    elif result[OUTCOME] == OutcomeKind.DUPLICATED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=ERROR_DETAIL[OutcomeKind.DUPLICATED]
        )

    elif result[OUTCOME] == OutcomeKind.DATABASE_BUSY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=ERROR_DETAIL[OutcomeKind.DATABASE_BUSY]
        )

    raise RuntimeError(
        "Unrecognized business outcome for crop-plan monthly allocation replacement."
    )