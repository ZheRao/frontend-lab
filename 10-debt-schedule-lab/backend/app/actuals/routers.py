# app/actuals/routers.py

from fastapi import APIRouter

from app.actuals.qbo.router import router as qbo_router

router = APIRouter(prefix="/actuals", tags=["actuals"])

router.include_router(qbo_router)