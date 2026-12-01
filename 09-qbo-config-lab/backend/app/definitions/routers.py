# app/definitions/routers.py

from fastapi import APIRouter 

from app.definitions.crops.router import router as crops_router
from app.definitions.sources.router import router as sources_router
from app.definitions.cash_flow_categories.router import router as cash_flow_category_router
from app.definitions.config_sources.router import router as config_sources_router

router = APIRouter(prefix="/definitions", tags=["definitions"])

router.include_router(crops_router)
router.include_router(sources_router)
router.include_router(cash_flow_category_router)
router.include_router(config_sources_router)