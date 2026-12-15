# app/definitions/cash_flow_categories/schemas.py

from pydantic import BaseModel

class CashFlowCategoryData(BaseModel):
    id: int
    name: str
    name_standardized: str
    modified_by: str
    modified_at: str