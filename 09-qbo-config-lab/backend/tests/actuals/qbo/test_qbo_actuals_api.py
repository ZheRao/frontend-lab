# tests/actuals/qbo/test_qbo_actuals_api.py

import pytest
from fastapi.testclient import TestClient

import app.config as config
from app.main import app
from app.identity import current_user
from app.db.sqlite_connection import unit_of_work
from tests.clients.helpers import insert_client

BASE = "/actuals/qbo"   # adjust if the collector prefix differs
TEST_USER = "API Tester"

ROW_KEYS = {"id", "client_id", "fiscal_year", "source_id", "value", "memo", "modified_by", "modified_at"}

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
    body = dict(client_id=1, fiscal_year=2025, source_id=1, value=17263.43)
    body.update(overrides)
    return body

def get_rows(api, client_id=1, fiscal_year=2025):
    res = api.get(f"{BASE}/{client_id}/{fiscal_year}")
    assert res.status_code == 200
    return res.json()

#   --- GET -------------------------------------------------------------------------------------------------------

def test_get_with_no_records_returns_200_empty(api):
    assert get_rows(api) == []

#   --- POST: values ----------------------------------------------------------------------------------------------

def test_post_positive_value_is_created_and_persisted(api):
    res = api.post(BASE, json=payload(value=17263.43))
    assert res.status_code == 201
    created = res.json()
    assert set(created) == ROW_KEYS
    assert created["value"] == 17263.43
    assert get_rows(api) == [created]

def test_post_negative_value_preserves_sign(api):
    res = api.post(BASE, json=payload(value=-1250.75))
    assert res.status_code == 201
    assert res.json()["value"] == -1250.75
    assert get_rows(api)[0]["value"] == -1250.75

def test_post_zero_is_preserved(api):
    res = api.post(BASE, json=payload(value=0))
    assert res.status_code == 201
    assert res.json()["value"] == 0
    assert get_rows(api)[0]["value"] == 0

#   --- POST: references ------------------------------------------------------------------------------------------

@pytest.mark.parametrize("override", [{"client_id": 999}, {"source_id": 999}])
def test_post_invalid_reference_returns_422_and_writes_nothing(api, override):
    res = api.post(BASE, json=payload(**override))
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == "INVALID_REFERENCE"
    assert get_rows(api) == []

#   --- append-only history ---------------------------------------------------------------------------------------

def test_multiple_posts_for_same_identity_are_all_retained(api):
    for value in (100, 200, 300):
        assert api.post(BASE, json=payload(value=value)).status_code == 201
    assert len(get_rows(api)) == 3

def test_get_after_multiple_posts_returns_full_history_newest_first(api):
    created = [api.post(BASE, json=payload(value=v)).json() for v in (100, 200, 300)]
    rows = get_rows(api)
    ids = [r["id"] for r in rows]
    assert ids == sorted(ids, reverse=True)
    assert [r["value"] for r in rows] == [300, 200, 100]
    assert {r["id"] for r in rows} == {c["id"] for c in created}

#   --- scoping ---------------------------------------------------------------------------------------------------

def test_get_is_isolated_by_fiscal_year(api):
    api.post(BASE, json=payload(fiscal_year=2025, value=100))
    api.post(BASE, json=payload(fiscal_year=2026, value=200))
    rows = get_rows(api, fiscal_year=2025)
    assert len(rows) == 1
    assert rows[0]["fiscal_year"] == 2025
    assert rows[0]["value"] == 100

def test_get_is_isolated_by_client(api):
    api.post(BASE, json=payload(client_id=1, value=100))
    api.post(BASE, json=payload(client_id=2, value=200))
    rows = get_rows(api, client_id=1)
    assert len(rows) == 1
    assert rows[0]["client_id"] == 1
    assert rows[0]["value"] == 100

#   --- identity and optional fields ------------------------------------------------------------------------------

def test_post_without_modified_by_records_authenticated_user(api):
    body = payload()
    assert "modified_by" not in body
    res = api.post(BASE, json=body)
    assert res.status_code == 201
    assert res.json()["modified_by"] == TEST_USER

def test_post_without_memo_is_accepted_with_null_memo(api):
    body = payload()
    assert "memo" not in body
    res = api.post(BASE, json=body)
    assert res.status_code == 201
    assert res.json()["memo"] is None
    assert get_rows(api)[0]["memo"] is None