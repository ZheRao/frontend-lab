# tests/forecast/inputs/monthly_allocation/test_monthly_allocation_service.py

import sqlite3
import pytest

from app.conventions import BackendKeys, OutcomeKind
from app.db.sqlite_connection import unit_of_work
from app.forecast.inputs.monthly_allocation import service
from app.forecast.inputs.monthly_allocation.service import (
    list_monthly_allocation,
    insert_monthly_allocation,
    modify_monthly_allocation,
    remove_monthly_allocation,
)
from tests.clients.helpers import insert_client

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

ROW_KEYS = {"client_id", "forecast_year", "source_id", "month_id", "perc", "modified_by", "modified_at"}
ALL_MONTHS = list(range(1, 13))
EVEN = [100 / 12] * 12

#   --- helpers ---------------------------------------------------------------------------------------------------

@pytest.fixture
def client_ids(db_path):
    """Two committed clients: ids 1 and 2."""
    with unit_of_work(db_path) as conn:
        insert_client(conn, "Farm A")
        insert_client(conn, "Farm B")
    return 1, 2

def row_count(db_path):
    conn = sqlite3.connect(db_path)
    try:
        return conn.execute("SELECT COUNT(*) FROM monthly_allocation").fetchone()[0]
    finally:
        conn.close()

def insert(db_path, month_ids=None, percs=None, **overrides):
    """insert_monthly_allocation with valid defaults (client 1, 2026, source 1, even over 12 months)."""
    args = dict(
        client_id=1, forecast_year=2026, source_id=1,
        month_ids=ALL_MONTHS if month_ids is None else month_ids,
        percs=EVEN if percs is None else percs,
        modified_by="Test User",
    )
    args.update(overrides)
    return insert_monthly_allocation(db_path, **args)

def modify(db_path, month_id, perc, **overrides):
    args = dict(client_id=1, forecast_year=2026, source_id=1,
                month_id=month_id, perc=perc, modified_by="Editor")
    args.update(overrides)
    return modify_monthly_allocation(db_path, **args)

def schedule(db_path, client_id=1, forecast_year=2026, source_id=1):
    out = list_monthly_allocation(db_path, client_id, forecast_year, source_id)
    assert out[OUTCOME] == OutcomeKind.REFRESHED
    return out[RESULT]

#   --- list ------------------------------------------------------------------------------------------------------

def test_list_with_no_schedule_is_refreshed_and_empty(db_path, client_ids):
    assert schedule(db_path) == []

def test_list_is_ordered_by_month(db_path, client_ids):
    insert(db_path, month_ids=[12, 3, 7], percs=[10, 20, 70])
    assert [r["month_id"] for r in schedule(db_path)] == [3, 7, 12]

@pytest.mark.parametrize("other", [
    {"client_id": 2},
    {"source_id": 2},
])
def test_list_is_scoped_to_client_year_and_source(db_path, client_ids, other):
    insert(db_path)                                   # client 1, source 1
    insert(db_path, percs=[50] * 2, month_ids=[1, 2], **other)
    rows = schedule(db_path)
    assert len(rows) == 12
    assert all(r["client_id"] == 1 and r["source_id"] == 1 for r in rows)

#   --- insert: shapes the three modes produce --------------------------------------------------------------------

def test_insert_even_over_all_months_creates_12_rows(db_path, client_ids):
    out = insert(db_path)
    assert out[OUTCOME] == OutcomeKind.CREATED
    rows = out[RESULT]
    assert len(rows) == 12
    assert all(set(r) == ROW_KEYS for r in rows)
    assert [r["month_id"] for r in rows] == ALL_MONTHS
    assert all(r["perc"] == pytest.approx(100 / 12) for r in rows)
    assert all(r["modified_by"] == "Test User" for r in rows)

def test_insert_selected_months_stores_only_those_months(db_path, client_ids):
    out = insert(db_path, month_ids=[4, 5, 6, 7], percs=[25] * 4)
    assert out[OUTCOME] == OutcomeKind.CREATED
    assert [r["month_id"] for r in schedule(db_path)] == [4, 5, 6, 7]
    assert row_count(db_path) == 4

def test_insert_custom_percentages_are_stored_as_given(db_path, client_ids):
    insert(db_path, month_ids=[1, 6], percs=[30, 70])
    assert {r["month_id"]: r["perc"] for r in schedule(db_path)} == {1: 30, 6: 70}

#   --- insert: validation, nothing written on failure ------------------------------------------------------------

def test_mismatched_array_lengths_are_rejected(db_path, client_ids):
    out = insert(db_path, month_ids=[1, 2, 3], percs=[50, 50])
    assert out[OUTCOME] == OutcomeKind.DIFF_PAIRED_ARRAY_LEN
    assert row_count(db_path) == 0

@pytest.mark.parametrize("bad_month", [0, 13, -1])
def test_out_of_range_month_is_rejected(db_path, client_ids, bad_month):
    out = insert(db_path, month_ids=[1, bad_month], percs=[50, 50])
    assert out[OUTCOME] == OutcomeKind.INVALID_VALUE
    assert row_count(db_path) == 0

@pytest.mark.parametrize("bad_perc", [-0.01, 100.01, 150])
def test_out_of_range_percentage_is_rejected(db_path, client_ids, bad_perc):
    out = insert(db_path, month_ids=[1, 2], percs=[50, bad_perc])
    assert out[OUTCOME] == OutcomeKind.INVALID_PERC
    assert row_count(db_path) == 0

def test_percentage_boundaries_are_accepted(db_path, client_ids):
    # Guards the 0-100 scale end to end: fails if the schema CHECK and the service validator disagree.
    out = insert(db_path, month_ids=[1, 2], percs=[0, 100])
    assert out[OUTCOME] == OutcomeKind.CREATED
    assert {r["month_id"]: r["perc"] for r in schedule(db_path)} == {1: 0, 2: 100}

def test_db_check_rejects_out_of_range_even_if_service_validation_is_bypassed(db_path, client_ids, monkeypatch):
    # Backstop invariant: whatever outcome is reported, an out-of-range percentage is never persisted.
    monkeypatch.setattr(service, "_validate_perc", lambda perc: True)
    out = insert(db_path, month_ids=[1], percs=[150])
    assert out[OUTCOME] != OutcomeKind.CREATED
    assert row_count(db_path) == 0

#   --- insert: totals are the user's responsibility (documented decision) ----------------------------------------

@pytest.mark.parametrize("percs", [[50, 50, 100], [10, 10, 10]])   # 200% and 30%
def test_totals_not_summing_to_100_are_accepted(db_path, client_ids, percs):
    out = insert(db_path, month_ids=[1, 2, 3], percs=percs)
    assert out[OUTCOME] == OutcomeKind.CREATED

#   --- insert: uniqueness and atomicity --------------------------------------------------------------------------

def test_duplicate_month_in_one_request_writes_nothing(db_path, client_ids):
    out = insert(db_path, month_ids=[1, 2, 2], percs=[30, 30, 40])
    assert out[OUTCOME] == OutcomeKind.DUPLICATED
    assert row_count(db_path) == 0

def test_insert_over_existing_schedule_is_rejected_and_existing_untouched(db_path, client_ids):
    insert(db_path)
    before = schedule(db_path)
    out = insert(db_path, month_ids=[1], percs=[100])
    assert out[OUTCOME] == OutcomeKind.DUPLICATED
    assert schedule(db_path) == before

@pytest.mark.parametrize("override", [
    {"client_id": 999},
    {"source_id": 999},
    {"forecast_year": 1999},
])
def test_unknown_reference_is_rejected_and_nothing_written(db_path, client_ids, override):
    out = insert(db_path, **override)
    assert out[OUTCOME] == OutcomeKind.INVALID_REFERENCE
    assert row_count(db_path) == 0

#   --- modify ----------------------------------------------------------------------------------------------------

def test_modify_updates_one_month_and_leaves_others_unchanged(db_path, client_ids):
    insert(db_path)
    before = {r["month_id"]: r for r in schedule(db_path)}
    out = modify(db_path, month_id=3, perc=40)
    assert out[OUTCOME] == OutcomeKind.UPDATED
    assert out[RESULT]["perc"] == 40
    assert out[RESULT]["modified_by"] == "Editor"
    after = {r["month_id"]: r for r in schedule(db_path)}
    assert after[3]["perc"] == 40
    assert all(after[m] == before[m] for m in ALL_MONTHS if m != 3)
    assert row_count(db_path) == 12   # modify never inserts

def test_modify_missing_month_is_not_found_and_creates_nothing(db_path, client_ids):
    insert(db_path, month_ids=[1, 2], percs=[50, 50])
    out = modify(db_path, month_id=5, perc=10)
    assert out[OUTCOME] == OutcomeKind.NOT_FOUND
    assert row_count(db_path) == 2

def test_modify_with_no_schedule_is_not_found(db_path, client_ids):
    assert modify(db_path, month_id=1, perc=10)[OUTCOME] == OutcomeKind.NOT_FOUND

@pytest.mark.parametrize("month_id, perc, expected", [
    (13, 10, OutcomeKind.INVALID_VALUE),
    (1, -1, OutcomeKind.INVALID_PERC),
    (1, 101, OutcomeKind.INVALID_PERC),
])
def test_modify_invalid_input_is_rejected_and_unchanged(db_path, client_ids, month_id, perc, expected):
    insert(db_path)
    before = schedule(db_path)
    assert modify(db_path, month_id=month_id, perc=perc)[OUTCOME] == expected
    assert schedule(db_path) == before

#   --- remove ----------------------------------------------------------------------------------------------------

def test_remove_deletes_the_whole_schedule_for_that_source_only(db_path, client_ids):
    insert(db_path)                                       # source 1
    insert(db_path, source_id=2, month_ids=[1], percs=[100])
    out = remove_monthly_allocation(db_path, 1, 2026, 1)
    assert out[OUTCOME] == OutcomeKind.DELETED
    assert out[RESULT] == {"client_id": 1, "forecast_year": 2026, "source_id": 1}
    assert schedule(db_path) == []
    assert len(schedule(db_path, source_id=2)) == 1

def test_remove_with_no_schedule_is_not_found(db_path, client_ids):
    assert remove_monthly_allocation(db_path, 1, 2026, 1)[OUTCOME] == OutcomeKind.NOT_FOUND

def test_reinsert_after_remove_is_allowed(db_path, client_ids):
    # The mode-switch flow: remove the old schedule, then insert the new one.
    insert(db_path)
    remove_monthly_allocation(db_path, 1, 2026, 1)
    out = insert(db_path, month_ids=[2, 8], percs=[40, 60])
    assert out[OUTCOME] == OutcomeKind.CREATED
    assert [r["month_id"] for r in schedule(db_path)] == [2, 8]

#   --- replace ---------------------------------------------------------------------------------------------------

from app.forecast.inputs.monthly_allocation.service import replace_monthly_allocation

def replace(db_path, month_ids, percs, **overrides):
    args = dict(client_id=1, forecast_year=2026, source_id=1,
                month_ids=month_ids, percs=percs, modified_by="Replacer")
    args.update(overrides)
    return replace_monthly_allocation(db_path, **args)

def test_replace_swaps_the_whole_schedule(db_path, client_ids):
    insert(db_path)                                            # even over 12 months
    out = replace(db_path, month_ids=[3, 9], percs=[40, 60])
    assert out[OUTCOME] == OutcomeKind.UPDATED
    rows = schedule(db_path)
    assert {r["month_id"]: r["perc"] for r in rows} == {3: 40, 9: 60}
    assert all(r["modified_by"] == "Replacer" for r in rows)
    assert out[RESULT] == rows

def test_replace_without_existing_schedule_creates_one(db_path, client_ids):
    # Documents upsert behaviour: the delete matches nothing, the insert proceeds.
    out = replace(db_path, month_ids=[1], percs=[100])
    assert out[OUTCOME] == OutcomeKind.UPDATED
    assert len(schedule(db_path)) == 1

def test_replace_with_empty_arrays_clears_the_schedule(db_path, client_ids):
    # Documents the "switched mode, saved nothing" case: user responsibility by decision.
    insert(db_path)
    out = replace(db_path, month_ids=[], percs=[])
    assert out[OUTCOME] == OutcomeKind.UPDATED
    assert schedule(db_path) == []

def test_replace_is_scoped_to_one_source(db_path, client_ids):
    insert(db_path)                                            # client 1, source 1
    insert(db_path, source_id=2, month_ids=[1], percs=[100])
    insert(db_path, client_id=2, month_ids=[2], percs=[100])
    replace(db_path, month_ids=[5], percs=[100])
    assert len(schedule(db_path, source_id=2)) == 1
    assert len(schedule(db_path, client_id=2)) == 1

@pytest.mark.parametrize("month_ids, percs, expected", [
    ([1, 2], [100], OutcomeKind.DIFF_PAIRED_ARRAY_LEN),
    ([13], [100], OutcomeKind.INVALID_VALUE),
    ([1], [101], OutcomeKind.INVALID_PERC),
])
def test_replace_validation_failure_leaves_existing_schedule(db_path, client_ids, month_ids, percs, expected):
    insert(db_path)
    before = schedule(db_path)
    assert replace(db_path, month_ids=month_ids, percs=percs)[OUTCOME] == expected
    assert schedule(db_path) == before

def test_replace_with_duplicate_months_rolls_back_the_delete(db_path, client_ids):
    # The atomicity invariant: the delete already ran inside the transaction, and must be undone.
    insert(db_path)
    before = schedule(db_path)
    out = replace(db_path, month_ids=[1, 1], percs=[50, 50])
    assert out[OUTCOME] == OutcomeKind.DUPLICATED
    assert schedule(db_path) == before

def test_replace_failure_mid_transaction_keeps_existing_schedule(db_path, client_ids, monkeypatch):
    # Any database error after the delete must leave the old schedule intact, whatever outcome is reported.
    insert(db_path)
    before = schedule(db_path)
    def boom(*args, **kwargs):
        raise sqlite3.OperationalError("simulated failure after delete")
    monkeypatch.setattr(service, "_post_monthly_allocations_no_crop", boom)
    out = replace(db_path, month_ids=[1], percs=[100])
    assert out[OUTCOME] != OutcomeKind.UPDATED
    assert schedule(db_path) == before

@pytest.mark.parametrize("override", [{"client_id": 999}, {"source_id": 999}, {"forecast_year": 1999}])
def test_replace_unknown_reference_is_rejected_and_nothing_written(db_path, client_ids, override):
    out = replace(db_path, month_ids=[1], percs=[100], **override)
    assert out[OUTCOME] == OutcomeKind.INVALID_REFERENCE
    assert row_count(db_path) == 0