# app/forecast/inputs/routers.py

from fastapi import APIRouter

from app.forecast.inputs.crop_plan.router import router as crop_plan_router
from app.forecast.inputs.qbo.router import router as qbo_router
from app.forecast.inputs.monthly_allocation.router import router as monthly_allocation_router
from app.forecast.inputs.debt_schedule.router import router as debt_schedule_router

router = APIRouter(prefix="/inputs", tags=["inputs"])

router.include_router(crop_plan_router)
router.include_router(qbo_router)
router.include_router(monthly_allocation_router)
router.include_router(debt_schedule_router)