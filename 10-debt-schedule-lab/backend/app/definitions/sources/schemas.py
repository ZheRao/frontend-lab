# app/definitions/sources/schemas.py

from pydantic import BaseModel

class SourceData(BaseModel):
    id: int
    name: str
    name_standardized: str
    cash_flow_category_id: int
    config_source_id: int
    is_positive_signed: bool      # stored as 0/1; Pydantic coerces to bool
    modified_by: str
    modified_at: str