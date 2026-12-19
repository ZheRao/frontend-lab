# app/forecast/inputs/debt_schedule/schemas.py

from pydantic import BaseModel 

class DebtScheduleLoanResponse(BaseModel):
    loan_id: int 
    source_id: int 
    loan_name: str 
    memo: str | None = None
    principal_outstanding: float 
    interest_rate: float 
    interest_included: bool 
    payments: dict[str, float]

class DebtScheduleAdditional(BaseModel):
    total_scheduled_payments: float 
    unaccounted_interest: float

class DebtScheduleResponse(BaseModel):
    client_id: int 
    forecast_year: int 
    loans: list[DebtScheduleLoanResponse] 
    summary: DebtScheduleAdditional

class DebtSchedulePostRequest(BaseModel):
    client_id: int 
    forecast_year: int 
    source_id: int 
    loan_name: str 
    memo: str | None = None 
    principal_outstanding: float 
    interest_rate: float 
    interest_included: bool 
    month_ids: list[int]
    amounts: list[float]

class DebtSchedulePatchRequest(BaseModel):
    source_id: int 
    loan_name: str 
    memo: str | None = None 
    principal_outstanding: float 
    interest_rate: float 
    interest_included: bool 
    month_ids: list[int]
    amounts: list[float]