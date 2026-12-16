# app/clients/schemas.py

from pydantic import BaseModel

class ClientModifyRequest(BaseModel):
    name: str
    fiscal_year_end: int

class Client(BaseModel):
    id: int
    name: str 
    fiscal_year_end: int
    modified_by: str