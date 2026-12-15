# app/forecast/inputs/monthly_allocation/schemas.py

from pydantic import BaseModel 

class MonthlyAllocationData(BaseModel):
    client_id: int 
    forecast_year: int 
    source_id: int 
    month_id: int 
    perc: float 
    modified_by: str 
    modified_at: str 

class MonthlyAllocationUpdateRequest(BaseModel):
    month_ids: list[int]
    percs: list[float]

class MonthlyAllocationCreateRequest(BaseModel):
    client_id: int
    forecast_year: int 
    source_id: int 
    month_ids: list[int] 
    percs: list[float]


class MonthlyAllocationCrop(BaseModel):
    client_id: int 
    forecast_year: int 
    crop_id: int
    source_id: int 
    month_id: int 
    perc: float 
    modified_by: str 
    modified_at: str 

class MonthlyAllocationCropCreateSingle(BaseModel):
    client_id: int
    forecast_year: int 
    crop_id: int
    source_id: int 
    month_ids: list[int] 
    percs: list[float]

class MonthlyAllocationCropCreateBatch(BaseModel):
    client_id: int
    forecast_year: int 
    crop_ids: list[int]
    source_id: int 
    month_ids: list[int] 
    percs: list[float]

class MonthlyAllocationCropCoverage(BaseModel):
    client_id: int 
    forecast_year: int 
    crop_id: int
    source_id: int 