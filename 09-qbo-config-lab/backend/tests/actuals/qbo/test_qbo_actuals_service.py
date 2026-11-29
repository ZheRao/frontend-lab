# tests/actuals/qbo/test_qbo_actuals_service.py

import sqlite3
import pytest

from app.conventions import BackendKeys, OutcomeKind
from app.db.sqlite_connection import unit_of_work
from app.actuals.qbo.service import insert_qbo_actual, list_qbo_actuals
from tests.clients.helpers import insert_client

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

ROW_KEYS = {"id", "client_id", "fiscal_year", "source_id", "value", "memo", "modified_by", "modified_at"}

#   --- helpers ---------------------------------------------------------------------------------------------------

@pytest.fixture
def client_ids(db_path):
    """Two committed clients: ids 1 and 2."""
    with unit_of_work(db_path) as conn:
        insert_client(conn, "Farm A")
        insert_client(conn, "Farm B")
    return 1, 2

def actual_count(db_path):
    conn = sqlite3.connect(db_path)
    try:
        return conn.execute("SELECT COUNT(*) FROM qbo_actuals").fetchone()[0]
    finally:
        conn.close()

def insert(db_path, **overrides):
    """insert_qbo_actual with valid defaults (client 1, fiscal 2025, source 1); override per test."""
    args = dict(client_id=1, fiscal_year=2025, source_id=1, value=17263.43, modified_by="Test User")
    args.update(overrides)
    return insert_qbo_actual(db_path, **args)

def rows(db_path, client_id=1, fiscal_year=2025):
    out = list_qbo_actuals(db_path, client_id=client_id, fiscal_year=fiscal_year)
    assert out[OUTCOME] == OutcomeKind.REFRESHED
    return out[RESULT]

#   --- list ------------------------------------------------------------------------------------------------------

def test_list_with_no_records_is_refreshed_and_empty(db_path, client_ids):
    assert rows(db_path) == []

#   --- insert: values --------------------------------------------------------------------------------------------

def test_insert_positive_value_is_created_and_persisted(db_path, client_ids):
    out = insert(db_path, value=17263.43)
    assert out[OUTCOME] == OutcomeKind.CREATED
    created = out[RESULT]
    assert set(created) == ROW_KEYS
    assert created["value"] == 17263.43
    assert rows(db_path) == [created]

def test_insert_negative_value_preserves_sign(db_path, client_ids):
    out = insert(db_path, value=-1250.75)
    assert out[OUTCOME] == OutcomeKind.CREATED
    assert out[RESULT]["value"] == -1250.75
    assert rows(db_path)[0]["value"] == -1250.75

def test_insert_zero_is_preserved(db_path, client_ids):
    out = insert(db_path, value=0)
    assert out[OUTCOME] == OutcomeKind.CREATED
    assert out[RESULT]["value"] == 0
    assert rows(db_path)[0]["value"] == 0

#   --- insert: references ----------------------------------------------------------------------------------------

@pytest.mark.parametrize("override", [{"client_id": 999}, {"source_id": 999}])
def test_insert_invalid_reference_is_rejected_and_nothing_written(db_path, client_ids, override):
    out = insert(db_path, **override)
    assert out[OUTCOME] == OutcomeKind.INVALID_REFERENCE
    assert RESULT not in out
    assert actual_count(db_path) == 0

#   --- append-only history ---------------------------------------------------------------------------------------

def test_multiple_inserts_for_same_identity_are_all_retained(db_path, client_ids):
    for value in (100, 200, 300):
        assert insert(db_path, value=value)[OUTCOME] == OutcomeKind.CREATED
    assert actual_count(db_path) == 3

def test_list_returns_full_history_newest_first(db_path, client_ids):
    created = [insert(db_path, value=v)[RESULT] for v in (100, 200, 300)]
    listed = rows(db_path)
    ids = [r["id"] for r in listed]
    assert ids == sorted(ids, reverse=True)
    assert [r["value"] for r in listed] == [300, 200, 100]
    assert {r["id"] for r in listed} == {c["id"] for c in created}

#   --- scoping ---------------------------------------------------------------------------------------------------

def test_list_is_isolated_by_fiscal_year(db_path, client_ids):
    insert(db_path, fiscal_year=2025, value=100)
    insert(db_path, fiscal_year=2026, value=200)
    listed = rows(db_path, fiscal_year=2025)
    assert len(listed) == 1
    assert listed[0]["fiscal_year"] == 2025
    assert listed[0]["value"] == 100

def test_list_is_isolated_by_client(db_path, client_ids):
    insert(db_path, client_id=1, value=100)
    insert(db_path, client_id=2, value=200)
    listed = rows(db_path, client_id=1)
    assert len(listed) == 1
    assert listed[0]["client_id"] == 1
    assert listed[0]["value"] == 100

#   --- identity and optional fields ------------------------------------------------------------------------------

def test_insert_records_supplied_modified_by(db_path, client_ids):
    out = insert(db_path, modified_by="Service Caller")
    assert out[RESULT]["modified_by"] == "Service Caller"

def test_insert_without_memo_stores_null(db_path, client_ids):
    out = insert(db_path)   # memo omitted, relies on the default
    assert out[OUTCOME] == OutcomeKind.CREATED
    assert out[RESULT]["memo"] is None
    assert rows(db_path)[0]["memo"] is None

def test_insert_with_memo_stores_it(db_path, client_ids):
    out = insert(db_path, memo="year-end close")
    assert out[RESULT]["memo"] == "year-end close"