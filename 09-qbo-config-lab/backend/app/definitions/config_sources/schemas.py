# app/definitions/config_sources/schemas.py

from pydantic import BaseModel

class ConfigSourceData(BaseModel):
    id: int
    name: str
    name_standardized: str
    modified_by: str
    modified_at: str