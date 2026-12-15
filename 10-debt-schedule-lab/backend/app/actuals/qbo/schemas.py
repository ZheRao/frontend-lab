# app/actuals/qbo/schemas.py

from pydantic import BaseModel, Field

class QBOActualData(BaseModel):
    id: int 
    client_id: int 
    fiscal_year: int 
    source_id: int 
    value: float 
    memo: str | None 
    modified_by: str 
    modified_at: str 

class QBOActualCreateRequest(BaseModel):
    client_id: int 
    fiscal_year: int 
    source_id: int 
    value: float = Field(allow_inf_nan=False)
    memo: str | None = None