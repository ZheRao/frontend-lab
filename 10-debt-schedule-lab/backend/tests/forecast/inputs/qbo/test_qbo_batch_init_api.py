# tests/forecast/inputs/qbo/test_qbo_batch_init_api.py

import sqlite3
import pytest
from fastapi.testclient import TestClient

import app.config as config
from app.main import app
from app.identity import current_user
from app.conventions import BackendKeys, OutcomeKind
from app.db.sqlite_connection import unit_of_work
from app.forecast.inputs.qbo import router as qbo_router
from app.forecast.inputs.qbo.service import insert_config
from app.actuals.qbo.service import insert_qbo_actual
from app.forecast.inputs.monthly_allocation.service import insert_monthly_allocation
from tests.clients.helpers import insert_client

OUTCOME = BackendKeys.OUTCOME
VIOLATION = BackendKeys.VIOLATION_DETAIL

URL = "/forecast/inputs/qbo/init-sources"   # adjust if the collector prefix differs
TEST_USER = "API Tester"
YEAR = 2026

#   --- fixtures --------------------------------------------------------------------------------------------------

@pytest.fixture
def api(db_path, monkeypatch):
    monkeypatch.setattr(config, "DB_PATH", db_path)
    with unit_of_work(db_path) as conn:
        insert_client(conn, "Farm A")
        insert_client(conn, "Farm B")
    app.dependency_overrides[current_user] = lambda: TEST_USER
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(current_user, None)

def body(**overrides):
    b = dict(client_id=1, forecast_year=YEAR, source_ids=[1, 2])
    b.update(overrides)
    return b

def counts(db_path):
    conn = sqlite3.connect(db_path)
    try:
        return tuple(
            conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
            for t in ("qbo_actuals", "qbo_configurations", "monthly_allocation")
        )
    finally:
        conn.close()

def patch_outcome(monkeypatch, result):
    monkeypatch.setattr(qbo_router, "batch_init", lambda *a, **k: result)

#   --- success ---------------------------------------------------------------------------------------------------

def test_init_returns_201_with_initialized_source_ids(api, db_path):
    res = api.post(URL, json=body(source_ids=[1, 2]))
    assert res.status_code == 201
    assert res.json() == [1, 2]
    assert counts(db_path) == (2, 2, 24)

def test_init_records_authenticated_user(api, db_path):
    api.post(URL, json=body(source_ids=[1]))
    conn = sqlite3.connect(db_path)
    try:
        for table in ("qbo_actuals", "qbo_configurations", "monthly_allocation"):
            users = {r[0] for r in conn.execute(f"SELECT modified_by FROM {table}")}
            assert users == {TEST_USER}
    finally:
        conn.close()

#   --- request-level failures ------------------------------------------------------------------------------------

def test_empty_source_list_returns_422(api, db_path):
    res = api.post(URL, json=body(source_ids=[]))
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == "EMPTY_INPUT"
    assert counts(db_path) == (0, 0, 0)

def test_repeated_source_returns_409(api, db_path):
    res = api.post(URL, json=body(source_ids=[1, 1]))
    assert res.status_code == 409
    assert res.json()["detail"]["code"] == "DUPLICATED_SOURCE"
    assert counts(db_path) == (0, 0, 0)

@pytest.mark.parametrize("override", [{"source_ids": [1, 999]}, {"client_id": 999}])
def test_invalid_reference_returns_422_and_writes_nothing(api, db_path, override):
    res = api.post(URL, json=body(**override))
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == "INVALID_REFERENCE"
    assert counts(db_path) == (0, 0, 0)

def test_missing_field_returns_422(api):
    b = body()
    del b["source_ids"]
    assert api.post(URL, json=b).status_code == 422

#   --- preflight conflicts ---------------------------------------------------------------------------------------

def assert_violation(res, source_id):
    assert res.status_code == 422
    detail = res.json()["detail"]
    assert detail["code"] == "EXCLUSIVITY_VIOLATION"
    assert str(source_id) in detail["message"]

def test_existing_actual_returns_violation_naming_source(api, db_path):
    insert_qbo_actual(db_path, client_id=1, fiscal_year=YEAR - 1, source_id=2, value=500, modified_by="x")
    before = counts(db_path)
    assert_violation(api.post(URL, json=body(source_ids=[1, 2])), 2)
    assert counts(db_path) == before

def test_existing_config_returns_violation_naming_source(api, db_path):
    insert_config(db_path, client_id=1, forecast_year=YEAR, source_id=2, revision_id=1,
                  perc_change=2.5, current_value=None, modified_by="x")
    before = counts(db_path)
    assert_violation(api.post(URL, json=body(source_ids=[1, 2])), 2)
    assert counts(db_path) == before

def test_existing_allocation_returns_violation_naming_source(api, db_path):
    # Also fails if the service's violation key and the router's key ever drift apart.
    insert_monthly_allocation(db_path, 1, YEAR, 2, [1], [100], "x")
    before = counts(db_path)
    assert_violation(api.post(URL, json=body(source_ids=[1, 2])), 2)
    assert counts(db_path) == before

def test_second_init_of_same_source_returns_violation(api, db_path):
    assert api.post(URL, json=body(source_ids=[1])).status_code == 201
    before = counts(db_path)
    assert_violation(api.post(URL, json=body(source_ids=[1])), 1)
    assert counts(db_path) == before

#   --- outcome mapping -------------------------------------------------------------------------------------------

@pytest.mark.parametrize("result, status, code", [
    ({OUTCOME: OutcomeKind.EMPTY_INPUT},       422, "EMPTY_INPUT"),
    ({OUTCOME: OutcomeKind.DUPLICATED},        409, "DUPLICATED_SOURCE"),
    ({OUTCOME: OutcomeKind.INVALID_REFERENCE}, 422, "INVALID_REFERENCE"),
    ({OUTCOME: OutcomeKind.DATABASE_BUSY},     503, "SERVICE_BUSY"),
])
def test_non_violation_outcomes_map_to_errors_not_201(api, monkeypatch, result, status, code):
    # Guards the nesting bug: none of these may fall through to a 201 with a null body.
    patch_outcome(monkeypatch, result)
    res = api.post(URL, json=body())
    assert res.status_code == status
    assert res.json()["detail"]["code"] == code

def test_unknown_violation_key_raises(api, monkeypatch):
    patch_outcome(monkeypatch, {OUTCOME: OutcomeKind.EXCLUSIVITY_VIOLATION, VIOLATION: {"something_else": [1]}})
    with pytest.raises(RuntimeError):
        api.post(URL, json=body())

def test_unknown_outcome_raises(api, monkeypatch):
    patch_outcome(monkeypatch, {OUTCOME: OutcomeKind.UNKNOWN})
    with pytest.raises(RuntimeError):
        api.post(URL, json=body())