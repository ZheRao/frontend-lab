# tests/forecast/inputs/qbo/test_qbo_service.py

import sqlite3
import pytest

from app.conventions import BackendKeys, OutcomeKind
from app.db.sqlite_connection import unit_of_work
from app.forecast.inputs.qbo import service
from app.forecast.inputs.qbo.service import insert_config, list_config
from tests.clients.helpers import insert_client

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

ROW_KEYS = {
    "id", "client_id", "forecast_year", "source_id", "revision_id",
    "perc_change", "current_value", "memo", "modified_by", "modified_at",
}

#   --- helpers ---------------------------------------------------------------------------------------------------

@pytest.fixture
def client_ids(db_path):
    """Two committed clients: ids 1 and 2."""
    with unit_of_work(db_path) as conn:
        insert_client(conn, "Farm A")
        insert_client(conn, "Farm B")
    return 1, 2

def config_count(db_path):
    conn = sqlite3.connect(db_path)
    try:
        return conn.execute("SELECT COUNT(*) FROM qbo_configurations").fetchone()[0]
    finally:
        conn.close()

def insert(db_path, **overrides):
    """insert_config with valid defaults (derived +2.5%, client 1, 2026, source 1, rev 1); override per test."""
    args = dict(
        client_id=1, forecast_year=2026, source_id=1, revision_id=1,
        perc_change=2.5, current_value=None, modified_by="Test User", memo=None,
    )
    args.update(overrides)
    return insert_config(db_path, **args)

#   --- insert: the mode contract ---------------------------------------------------------------------------------

def test_derived_mode_is_created(db_path, client_ids):
    out = insert(db_path, perc_change=2.5, current_value=None, memo="pre-seeding")
    assert out[OUTCOME] == OutcomeKind.CREATED
    row = out[RESULT]
    assert set(row) == ROW_KEYS
    assert row["perc_change"] == 2.5
    assert row["current_value"] is None
    assert row["memo"] == "pre-seeding"
    assert row["modified_by"] == "Test User"
    assert config_count(db_path) == 1

def test_fixed_mode_is_created(db_path, client_ids):
    out = insert(db_path, perc_change=None, current_value=18000)
    assert out[OUTCOME] == OutcomeKind.CREATED
    assert out[RESULT]["perc_change"] is None
    assert out[RESULT]["current_value"] == 18000
    assert config_count(db_path) == 1

@pytest.mark.parametrize("perc_change, current_value", [
    (2.5, 18000),   # both modes
    (None, None),   # neither mode
])
def test_exclusivity_is_rejected_and_nothing_written(db_path, client_ids, perc_change, current_value):
    out = insert(db_path, perc_change=perc_change, current_value=current_value)
    assert out[OUTCOME] == OutcomeKind.EXCLUSIVITY_VIOLATION
    assert RESULT not in out
    assert config_count(db_path) == 0

def test_negative_percentage_is_rejected_and_nothing_written(db_path, client_ids):
    out = insert(db_path, perc_change=-1, current_value=None)
    assert out[OUTCOME] == OutcomeKind.INVALID_PERC
    assert config_count(db_path) == 0

def test_zero_percentage_is_allowed(db_path, client_ids):
    assert insert(db_path, perc_change=0, current_value=None)[OUTCOME] == OutcomeKind.CREATED

def test_zero_fixed_value_is_allowed(db_path, client_ids):
    # Fixed $0 is how a source is "removed" from a revision.
    assert insert(db_path, perc_change=None, current_value=0)[OUTCOME] == OutcomeKind.CREATED

def test_negative_fixed_value_is_allowed(db_path, client_ids):
    assert insert(db_path, perc_change=None, current_value=-50)[OUTCOME] == OutcomeKind.CREATED

#   --- insert: database backstop ---------------------------------------------------------------------------------

@pytest.mark.parametrize("perc_change, current_value, expected", [
    (2.5, 18000, OutcomeKind.EXCLUSIVITY_VIOLATION),
    (-1, None, OutcomeKind.INVALID_PERC),
])
def test_db_checks_still_map_when_service_validation_is_bypassed(
    db_path, client_ids, monkeypatch, perc_change, current_value, expected
):
    # Simulates a validation gap: the CHECK constraints must still reject the row and map to the same outcome.
    monkeypatch.setattr(service, "_qbo_insert_validation", lambda *_: "passed")
    out = insert(db_path, perc_change=perc_change, current_value=current_value)
    assert out[OUTCOME] == expected
    assert config_count(db_path) == 0

#   --- insert: references ----------------------------------------------------------------------------------------

@pytest.mark.parametrize("override", [
    {"client_id": 999},
    {"source_id": 999},
    {"revision_id": 999},
    {"forecast_year": 1999},
])
def test_unknown_reference_is_rejected_and_nothing_written(db_path, client_ids, override):
    out = insert(db_path, **override)
    assert out[OUTCOME] == OutcomeKind.INVALID_REFERENCE
    assert config_count(db_path) == 0

#   --- insert: append-only ---------------------------------------------------------------------------------------

def test_repeated_saves_append_rather_than_overwrite(db_path, client_ids):
    first = insert(db_path, perc_change=2.5, current_value=None)[RESULT]
    second = insert(db_path, perc_change=None, current_value=18000)[RESULT]
    assert second["id"] > first["id"]
    assert config_count(db_path) == 2

#   --- list ------------------------------------------------------------------------------------------------------

def test_list_with_no_rows_is_refreshed_and_empty(db_path, client_ids):
    out = list_config(db_path, client_id=1, forecast_year=2026)
    assert out[OUTCOME] == OutcomeKind.REFRESHED
    assert out[RESULT] == []

def test_list_returns_every_row_across_revisions_including_superseded(db_path, client_ids):
    # The backend does no resolution: the frontend needs all raw rows, including history.
    insert(db_path, revision_id=1, perc_change=2.5, current_value=None)
    insert(db_path, revision_id=1, perc_change=3.0, current_value=None)   # supersedes the first in rev 1
    insert(db_path, revision_id=2, perc_change=None, current_value=18000)
    rows = list_config(db_path, client_id=1, forecast_year=2026)[RESULT]
    assert len(rows) == 3
    assert {r["revision_id"] for r in rows} == {1, 2}
    assert all(set(r) == ROW_KEYS for r in rows)

def test_list_is_scoped_to_client(db_path, client_ids):
    insert(db_path, client_id=1)
    insert(db_path, client_id=2)
    rows = list_config(db_path, client_id=1, forecast_year=2026)[RESULT]
    assert len(rows) == 1
    assert rows[0]["client_id"] == 1

def test_list_is_scoped_to_forecast_year(db_path, client_ids):
    insert(db_path, forecast_year=2026)
    insert(db_path, forecast_year=2027)
    rows = list_config(db_path, client_id=1, forecast_year=2026)[RESULT]
    assert len(rows) == 1
    assert rows[0]["forecast_year"] == 2026