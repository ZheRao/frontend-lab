# app/forecast/inputs/qbo/schemas.py

from pydantic import BaseModel 

class QBOConfigData(BaseModel):
    id: int
    client_id: int 
    forecast_year: int 
    source_id: int 
    revision_id: int 
    perc_change: float | None
    current_value: float | None
    memo: str | None
    modified_by: str 
    modified_at: str 


class QBOConfigCreateRequest(BaseModel):
    client_id: int 
    forecast_year: int 
    source_id: int 
    revision_id: int 
    perc_change: float | None
    current_value: float | None
    memo: str | None

class QBOBatchInit(BaseModel):
    client_id: int 
    forecast_year: int 
    source_ids: list[int]