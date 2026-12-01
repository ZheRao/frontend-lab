# tests/definitions/test_definitions_api.py

import pytest
from fastapi.testclient import TestClient

import app.config as config
from app.main import app
from app.conventions import BackendKeys, OutcomeKind
from app.definitions.sources import router as sources_router
from app.definitions.cash_flow_categories import router as categories_router
from app.definitions.config_sources import router as config_sources_router

OUTCOME = BackendKeys.OUTCOME

SOURCES = "/definitions/sources"
CATEGORIES = "/definitions/cash-flow-categories"
CONFIG_SOURCES = "/definitions/config-sources"

SOURCE_KEYS = {"id", "name", "name_standardized", "cash_flow_category_id", "config_source_id",
               "is_positive_signed", "modified_by", "modified_at"}
CATALOG_KEYS = {"id", "name", "name_standardized", "modified_by", "modified_at"}

#   --- fixtures --------------------------------------------------------------------------------------------------

@pytest.fixture
def api(db_path, monkeypatch):
    monkeypatch.setattr(config, "DB_PATH", db_path)
    return TestClient(app)

def get_ok(api, url):
    res = api.get(url)
    assert res.status_code == 200
    return res.json()

#   --- cash flow categories ----------------------------------------------------------------------------------------

def test_categories_return_the_seeded_set(api):
    rows = get_ok(api, CATEGORIES)
    assert all(set(r) == CATALOG_KEYS for r in rows)
    assert {r["name_standardized"] for r in rows} == {
        "cash_inflow_from_operations",
        "cash_inflow_from_financing",
        "direct_input_costs",
        "operating_expenses",
        "additional_cash_outflow",
    }

#   --- config sources --------------------------------------------------------------------------------------------

def test_config_sources_return_the_seeded_set(api):
    rows = get_ok(api, CONFIG_SOURCES)
    assert all(set(r) == CATALOG_KEYS for r in rows)
    assert {r["id"]: r["name_standardized"] for r in rows} == {
        1: "qbo_inputs_income_statement",
        2: "qbo_inputs_balance_sheet",
        3: "crop_plan",
        4: "debt_schedule",
    }

#   --- sources ---------------------------------------------------------------------------------------------------

def test_sources_have_the_expected_shape(api):
    rows = get_ok(api, SOURCES)
    assert len(rows) > 0
    assert all(set(r) == SOURCE_KEYS for r in rows)
    assert all(isinstance(r["is_positive_signed"], bool) for r in rows)

def test_sources_are_ordered_by_id(api):
    ids = [r["id"] for r in get_ok(api, SOURCES)]
    assert ids == sorted(ids)

def test_source_keys_are_unique(api):
    keys = [r["name_standardized"] for r in get_ok(api, SOURCES)]
    assert len(keys) == len(set(keys))

def test_every_source_points_at_an_existing_category_and_config_source(api):
    # The frontend builds the category tree from these ids, so a dangling id would drop a source from the page.
    category_ids = {r["id"] for r in get_ok(api, CATEGORIES)}
    config_source_ids = {r["id"] for r in get_ok(api, CONFIG_SOURCES)}
    for source in get_ok(api, SOURCES):
        assert source["cash_flow_category_id"] in category_ids, source["name_standardized"]
        assert source["config_source_id"] in config_source_ids, source["name_standardized"]

def test_known_source_has_expected_definition(api):
    # Spot check one row end to end: utilities is a QBO income-statement outflow under operating expenses.
    categories = {r["id"]: r["name_standardized"] for r in get_ok(api, CATEGORIES)}
    [utilities] = [r for r in get_ok(api, SOURCES) if r["name_standardized"] == "utilities"]
    assert categories[utilities["cash_flow_category_id"]] == "operating_expenses"
    assert utilities["config_source_id"] == 1
    assert utilities["is_positive_signed"] is False

def test_qbo_sources_exist_for_the_qbo_page(api):
    # The QBO page shows config sources 1 and 2 only; it must have something to show.
    qbo = [r for r in get_ok(api, SOURCES) if r["config_source_id"] in (1, 2)]
    assert len(qbo) > 0

#   --- outcome mapping -------------------------------------------------------------------------------------------

ENDPOINTS = [
    (sources_router,        "list_sources",              SOURCES),
    (categories_router,     "list_cash_flow_categories", CATEGORIES),
    (config_sources_router, "list_config_sources",       CONFIG_SOURCES),
]

@pytest.mark.parametrize("module, name, url", ENDPOINTS)
def test_busy_returns_503(api, monkeypatch, module, name, url):
    monkeypatch.setattr(module, name, lambda *a, **k: {OUTCOME: OutcomeKind.DATABASE_BUSY})
    res = api.get(url)
    assert res.status_code == 503
    assert res.json()["detail"]["code"] == "SERVICE_BUSY"

@pytest.mark.parametrize("module, name, url", ENDPOINTS)
def test_unknown_outcome_raises(api, monkeypatch, module, name, url):
    monkeypatch.setattr(module, name, lambda *a, **k: {OUTCOME: OutcomeKind.UNKNOWN})
    with pytest.raises(RuntimeError):
        api.get(url)