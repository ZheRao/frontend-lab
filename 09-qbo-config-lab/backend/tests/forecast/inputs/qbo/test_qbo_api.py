# tests/forecast/inputs/qbo/test_qbo_api.py

import pytest
from fastapi.testclient import TestClient

import app.config as config
from app.main import app
from app.identity import current_user
from app.conventions import BackendKeys, OutcomeKind
from app.db.sqlite_connection import unit_of_work
from app.forecast.inputs.qbo import router as qbo_router
from tests.clients.helpers import insert_client

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

BASE = "/forecast/inputs/qbo/configurations"   # adjust if the collector prefix differs
TEST_USER = "API Tester"

ROW_KEYS = {
    "id", "client_id", "forecast_year", "source_id", "revision_id",
    "perc_change", "current_value", "memo", "modified_by", "modified_at",
}

#   --- fixtures --------------------------------------------------------------------------------------------------

@pytest.fixture
def api(db_path, monkeypatch):
    """TestClient against the test database, with a fixed identity and two committed clients (ids 1, 2)."""
    monkeypatch.setattr(config, "DB_PATH", db_path)
    with unit_of_work(db_path) as conn:
        insert_client(conn, "Farm A")
        insert_client(conn, "Farm B")
    app.dependency_overrides[current_user] = lambda: TEST_USER
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(current_user, None)

def payload(**overrides):
    body = dict(
        client_id=1, forecast_year=2026, source_id=1, revision_id=1,
        perc_change=2.5, current_value=None, memo=None,
    )
    body.update(overrides)
    return body

def patch_outcome(monkeypatch, name, outcome):
    """Make the router's imported service function return a bare outcome."""
    monkeypatch.setattr(qbo_router, name, lambda *a, **k: {OUTCOME: outcome})

#   --- POST: end to end ------------------------------------------------------------------------------------------

def test_post_derived_returns_201_and_row(api):
    res = api.post(BASE, json=payload(perc_change=2.5, current_value=None, memo="pre-seeding"))
    assert res.status_code == 201
    body = res.json()
    assert set(body) == ROW_KEYS
    assert body["perc_change"] == 2.5
    assert body["current_value"] is None
    assert body["memo"] == "pre-seeding"

def test_post_fixed_returns_201(api):
    res = api.post(BASE, json=payload(perc_change=None, current_value=18000))
    assert res.status_code == 201
    assert res.json()["current_value"] == 18000
    assert res.json()["perc_change"] is None

def test_post_records_injected_identity_not_payload(api):
    # The identity comes from current_user, never from the request body.
    res = api.post(BASE, json=payload(modified_by="Spoofed"))
    assert res.status_code == 201
    assert res.json()["modified_by"] == TEST_USER

@pytest.mark.parametrize("override", [
    {"perc_change": 2.5, "current_value": 18000},
    {"perc_change": None, "current_value": None},
    {"perc_change": -1, "current_value": None},
    {"client_id": 999},
    {"source_id": 999},
])
def test_post_invalid_returns_422_and_writes_nothing(api, override):
    res = api.post(BASE, json=payload(**override))
    assert res.status_code == 422
    assert api.get(f"{BASE}/1/2026").json() == []

def test_post_missing_required_field_returns_422(api):
    body = payload()
    del body["source_id"]
    assert api.post(BASE, json=body).status_code == 422

#   --- POST: outcome mapping --------------------------------------------------------------------------------------

@pytest.mark.parametrize("outcome, status, code", [
    (OutcomeKind.INVALID_REFERENCE,     422, "INVALID_REFERENCE"),
    (OutcomeKind.EXCLUSIVITY_VIOLATION, 422, "EXCLUSIVITY_VIOLATION"),
    (OutcomeKind.INVALID_PERC,          422, "INVALID_PERC"),
    (OutcomeKind.DATABASE_BUSY,         503, "SERVICE_BUSY"),
])
def test_post_outcome_maps_to_status_and_detail(api, monkeypatch, outcome, status, code):
    patch_outcome(monkeypatch, "insert_config", outcome)
    res = api.post(BASE, json=payload())
    assert res.status_code == status
    detail = res.json()["detail"]
    assert detail["code"] == code
    assert detail["message"]

def test_post_unknown_outcome_raises(api, monkeypatch):
    patch_outcome(monkeypatch, "insert_config", OutcomeKind.UNKNOWN)
    with pytest.raises(RuntimeError):
        api.post(BASE, json=payload())

#   --- GET: end to end -------------------------------------------------------------------------------------------

def test_get_empty_returns_200_and_empty_list(api):
    res = api.get(f"{BASE}/1/2026")
    assert res.status_code == 200
    assert res.json() == []

def test_get_returns_all_rows_for_client_and_year(api):
    api.post(BASE, json=payload(revision_id=1, perc_change=2.5))
    api.post(BASE, json=payload(revision_id=1, perc_change=3.0))
    api.post(BASE, json=payload(revision_id=2, perc_change=None, current_value=18000))
    api.post(BASE, json=payload(client_id=2))
    res = api.get(f"{BASE}/1/2026")
    assert res.status_code == 200
    rows = res.json()
    assert len(rows) == 3
    assert all(set(r) == ROW_KEYS for r in rows)
    assert all(r["client_id"] == 1 for r in rows)

def test_get_unknown_client_returns_200_empty_not_404(api):
    # Documents the contract: an unknown client/year is an empty configuration, not an error.
    res = api.get(f"{BASE}/999/2026")
    assert res.status_code == 200
    assert res.json() == []

def test_get_non_integer_path_returns_422(api):
    assert api.get(f"{BASE}/abc/2026").status_code == 422

#   --- GET: outcome mapping ---------------------------------------------------------------------------------------

def test_get_busy_returns_503(api, monkeypatch):
    patch_outcome(monkeypatch, "list_config", OutcomeKind.DATABASE_BUSY)
    res = api.get(f"{BASE}/1/2026")
    assert res.status_code == 503
    assert res.json()["detail"]["code"] == "SERVICE_BUSY"

def test_get_unknown_outcome_raises(api, monkeypatch):
    patch_outcome(monkeypatch, "list_config", OutcomeKind.UNKNOWN)
    with pytest.raises(RuntimeError):
        api.get(f"{BASE}/1/2026")