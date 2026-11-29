# tests/forecast/inputs/monthly_allocation/test_monthly_allocation_api.py

import pytest
from fastapi.testclient import TestClient

import app.config as config
from app.main import app
from app.identity import current_user
from app.conventions import BackendKeys, OutcomeKind
from app.db.sqlite_connection import unit_of_work
from app.forecast.inputs.monthly_allocation import router as allocation_router
from tests.clients.helpers import insert_client

OUTCOME = BackendKeys.OUTCOME

BASE = "/forecast/inputs/monthly-allocations"   # adjust if the collector prefix differs
TEST_USER = "API Tester"
ROW_KEYS = {"client_id", "forecast_year", "source_id", "month_id", "perc", "modified_by", "modified_at"}
ALL_MONTHS = list(range(1, 13))
EVEN = [100 / 12] * 12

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

def create_body(**overrides):
    body = dict(client_id=1, forecast_year=2026, source_id=1, month_ids=ALL_MONTHS, percs=EVEN)
    body.update(overrides)
    return body

def path(client_id=1, forecast_year=2026, source_id=1):
    return f"{BASE}/{client_id}/{forecast_year}/{source_id}"

def get_schedule(api, **kw):
    res = api.get(path(**kw))
    assert res.status_code == 200
    return res.json()

def patch_outcome(monkeypatch, name, outcome):
    monkeypatch.setattr(allocation_router, name, lambda *a, **k: {OUTCOME: outcome})

#   --- GET -------------------------------------------------------------------------------------------------------

def test_get_with_no_schedule_returns_200_empty(api):
    assert get_schedule(api) == []

def test_get_returns_rows_ordered_by_month(api):
    api.post(BASE, json=create_body(month_ids=[12, 3, 7], percs=[10, 20, 70]))
    rows = get_schedule(api)
    assert [r["month_id"] for r in rows] == [3, 7, 12]
    assert all(set(r) == ROW_KEYS for r in rows)

def test_get_is_scoped_to_client_year_and_source(api):
    api.post(BASE, json=create_body())
    api.post(BASE, json=create_body(source_id=2, month_ids=[1], percs=[100]))
    assert len(get_schedule(api)) == 12
    assert len(get_schedule(api, source_id=2)) == 1

def test_get_non_integer_path_returns_422(api):
    assert api.get(f"{BASE}/abc/2026/1").status_code == 422

#   --- POST ------------------------------------------------------------------------------------------------------

def test_post_creates_schedule_and_returns_201(api):
    res = api.post(BASE, json=create_body())
    assert res.status_code == 201
    rows = res.json()
    assert len(rows) == 12
    assert [r["month_id"] for r in rows] == ALL_MONTHS
    assert all(r["modified_by"] == TEST_USER for r in rows)
    assert get_schedule(api) == rows

@pytest.mark.parametrize("override, code", [
    ({"month_ids": [1, 2], "percs": [100]}, "DIFF_PAIRED_ARRAY_LEN"),
    ({"month_ids": [13], "percs": [100]},   "INVALID_VALUE"),
    ({"month_ids": [1], "percs": [101]},    "INVALID_PERC"),
    ({"client_id": 999},                    "INVALID_REFERENCE"),
    ({"source_id": 999},                    "INVALID_REFERENCE"),
])
def test_post_invalid_returns_422_with_code_and_writes_nothing(api, override, code):
    res = api.post(BASE, json=create_body(**override))
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == code
    assert get_schedule(api) == []

def test_post_over_existing_schedule_returns_409_and_keeps_existing(api):
    api.post(BASE, json=create_body())
    before = get_schedule(api)
    res = api.post(BASE, json=create_body(month_ids=[1], percs=[100]))
    assert res.status_code == 409
    assert res.json()["detail"]["code"] == "DUPLICATED_ALLOCATION"
    assert get_schedule(api) == before

def test_post_missing_field_returns_422(api):
    body = create_body()
    del body["percs"]
    assert api.post(BASE, json=body).status_code == 422

#   --- PUT -------------------------------------------------------------------------------------------------------

def test_put_replaces_schedule_and_returns_200(api):
    api.post(BASE, json=create_body())
    res = api.put(path(), json={"month_ids": [4, 10], "percs": [30, 70]})
    assert res.status_code == 200
    assert {r["month_id"]: r["perc"] for r in res.json()} == {4: 30, 10: 70}
    assert all(r["modified_by"] == TEST_USER for r in res.json())
    assert get_schedule(api) == res.json()

def test_put_without_existing_schedule_creates_one(api):
    res = api.put(path(), json={"month_ids": [1], "percs": [100]})
    assert res.status_code == 200
    assert len(get_schedule(api)) == 1

@pytest.mark.parametrize("body, code", [
    ({"month_ids": [1, 2], "percs": [100]}, "DIFF_PAIRED_ARRAY_LEN"),
    ({"month_ids": [0], "percs": [100]},    "INVALID_VALUE"),
    ({"month_ids": [1], "percs": [-1]},     "INVALID_PERC"),
])
def test_put_invalid_returns_422_and_keeps_existing(api, body, code):
    api.post(BASE, json=create_body())
    before = get_schedule(api)
    res = api.put(path(), json=body)
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == code
    assert get_schedule(api) == before

def test_put_duplicate_months_returns_409_and_keeps_existing(api):
    api.post(BASE, json=create_body())
    before = get_schedule(api)
    res = api.put(path(), json={"month_ids": [2, 2], "percs": [50, 50]})
    assert res.status_code == 409
    assert get_schedule(api) == before

def test_put_unknown_reference_returns_422(api):
    res = api.put(path(client_id=999), json={"month_ids": [1], "percs": [100]})
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == "INVALID_REFERENCE"

#   --- DELETE is not exposed in phase 1 --------------------------------------------------------------------------

def test_delete_is_not_allowed(api):
    api.post(BASE, json=create_body())
    assert api.delete(path()).status_code == 405
    assert len(get_schedule(api)) == 12

#   --- outcome mapping -------------------------------------------------------------------------------------------

def test_get_busy_returns_503(api, monkeypatch):
    patch_outcome(monkeypatch, "list_monthly_allocation", OutcomeKind.DATABASE_BUSY)
    res = api.get(path())
    assert res.status_code == 503
    assert res.json()["detail"]["code"] == "SERVICE_BUSY"

@pytest.mark.parametrize("name, method", [
    ("insert_monthly_allocation", "post"),
    ("replace_monthly_allocation", "put"),
])
def test_write_busy_returns_503(api, monkeypatch, name, method):
    patch_outcome(monkeypatch, name, OutcomeKind.DATABASE_BUSY)
    res = api.post(BASE, json=create_body()) if method == "post" \
        else api.put(path(), json={"month_ids": [1], "percs": [100]})
    assert res.status_code == 503
    assert res.json()["detail"]["code"] == "SERVICE_BUSY"

@pytest.mark.parametrize("name, call", [
    ("list_monthly_allocation",    lambda api: api.get(path())),
    ("insert_monthly_allocation",  lambda api: api.post(BASE, json=create_body())),
    ("replace_monthly_allocation", lambda api: api.put(path(), json={"month_ids": [1], "percs": [100]})),
])
def test_unknown_outcome_raises(api, monkeypatch, name, call):
    patch_outcome(monkeypatch, name, OutcomeKind.UNKNOWN)
    with pytest.raises(RuntimeError):
        call(api)