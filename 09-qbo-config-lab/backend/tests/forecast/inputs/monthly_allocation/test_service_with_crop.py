# tests/forecast/inputs/monthly_allocation/test_service_with_crop.py
#
# Service-level tests for app/forecast/inputs/monthly_allocation/service_with_crop.py.
# These cover what the API tests can't reach without faking the database:
#   - validation returns before the transaction opens
#   - the all-crops replacement is atomic when the database fails partway through
#   - sqlite errors are translated into outcomes
#
# Assumptions (adjust if they don't hold):
#   - crops 1, 2 and sources 1, 2 exist in the seeded catalogs
#   - translate_sqlite_error maps an unrecognised sqlite3 error to something other than BUSY
#
# A hand-built sqlite3 exception carries no SQLite error code, so the real translator can't
# recognise it as BUSY. The busy cases therefore patch the translator: these tests check the
# service's kind -> outcome mapping and rollback, not the translator itself.

import sqlite3

import pytest

from app.conventions import BackendKeys, DBErrorKind, OutcomeKind
from app.db.sqlite_connection import unit_of_work
from app.forecast.inputs.monthly_allocation import service_with_crop as svc
from tests.clients.helpers import insert_client

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

USER = "Service Tester"
ALL_MONTHS = list(range(1, 13))
EVEN = [100 / 12] * 12

#   --- fixtures --------------------------------------------------------------------------------------------------

@pytest.fixture
def db(db_path):
    with unit_of_work(db_path) as conn:
        insert_client(conn, "Farm A")
    return db_path

def put_one(db, crop_id=1, source_id=1, month_ids=ALL_MONTHS, percs=EVEN):
    return svc.put_monthly_allocation_crop(db, 1, 2026, source_id, crop_id, month_ids, percs, USER)

def put_all(db, crop_ids=(1, 2), source_id=1, month_ids=ALL_MONTHS, percs=EVEN):
    return svc.put_monthly_allocation_crops(db, 1, 2026, source_id, list(crop_ids), month_ids, percs, USER)

def rows_for(db, crop_id):
    result = svc.list_allocation_crop(db, 1, 2026, crop_id)
    assert result[OUTCOME] == OutcomeKind.REFRESHED
    return result[RESULT]

def schedule(rows, source_id=1):
    return {r["month_id"]: r["perc"] for r in rows if r["source_id"] == source_id}

def locked(*a, **k):
    raise sqlite3.OperationalError("database is locked")

def unrecognised(*a, **k):
    raise sqlite3.DatabaseError("something unexpected")

def arrange_translation(monkeypatch, raiser):
    """For the busy case, make the service's translator report BUSY."""
    if raiser is locked:
        monkeypatch.setattr(svc, "translate_sqlite_error", lambda err: DBErrorKind.BUSY)

#   --- reads -----------------------------------------------------------------------------------------------------

def test_coverage_refreshed_with_distinct_pairs(db):
    put_one(db, crop_id=1, source_id=1)
    put_one(db, crop_id=2, source_id=2, month_ids=[1], percs=[100])
    result = svc.list_allocation_coverage(db, 1, 2026)
    assert result[OUTCOME] == OutcomeKind.REFRESHED
    assert {(r["crop_id"], r["source_id"]) for r in result[RESULT]} == {(1, 1), (2, 2)}
    assert len(result[RESULT]) == 2

def test_coverage_empty_is_refreshed_not_an_error(db):
    result = svc.list_allocation_coverage(db, 1, 2026)
    assert result == {OUTCOME: OutcomeKind.REFRESHED, RESULT: []}

def test_crop_list_empty_is_refreshed_not_an_error(db):
    assert rows_for(db, 1) == []

@pytest.mark.parametrize("helper, call", [
    ("_get_crop_coverage",           lambda db: svc.list_allocation_coverage(db, 1, 2026)),
    ("_get_monthly_allocation_crop", lambda db: svc.list_allocation_crop(db, 1, 2026, 1)),
])
@pytest.mark.parametrize("raiser, outcome", [
    (locked,       OutcomeKind.DATABASE_BUSY),
    (unrecognised, OutcomeKind.UNKNOWN),
])
def test_read_sqlite_errors_are_translated(db, monkeypatch, helper, call, raiser, outcome):
    monkeypatch.setattr(svc, helper, raiser)
    arrange_translation(monkeypatch, raiser)
    assert call(db) == {OUTCOME: outcome}

#   --- validation runs before the transaction --------------------------------------------------------------------

INVALID = [
    ([1, 2], [100],    OutcomeKind.DIFF_PAIRED_ARRAY_LEN),
    ([], [],           OutcomeKind.INVALID_VALUE),
    ([0], [100],       OutcomeKind.INVALID_VALUE),
    ([13], [100],      OutcomeKind.INVALID_VALUE),
    ([2, 2], [50, 50], OutcomeKind.INVALID_VALUE),
    ([1], [0],         OutcomeKind.INVALID_PERC),
    ([1], [-1],        OutcomeKind.INVALID_PERC),
    ([1], [100.0001],  OutcomeKind.INVALID_PERC),
]

@pytest.mark.parametrize("month_ids, percs, outcome", INVALID)
@pytest.mark.parametrize("put", [put_one, put_all])
def test_invalid_payload_returns_outcome_without_opening_a_transaction(db, monkeypatch, put, month_ids, percs, outcome):
    put(db)
    before = {c: rows_for(db, c) for c in (1, 2)}

    def must_not_open(*a, **k):
        raise AssertionError("validation should return before unit_of_work")
    monkeypatch.setattr(svc, "unit_of_work", must_not_open)

    assert put(db, month_ids=month_ids, percs=percs) == {OUTCOME: outcome}

    monkeypatch.undo()
    assert {c: rows_for(db, c) for c in (1, 2)} == before

@pytest.mark.parametrize("put", [put_one, put_all])
def test_boundary_values_are_accepted(db, put):
    assert put(db, month_ids=[1, 12], percs=[100, 0.0001]) == {OUTCOME: OutcomeKind.UPDATED}

#   --- single-crop replacement -----------------------------------------------------------------------------------

def test_put_one_replaces_rows_for_its_crop_and_source_only(db):
    put_one(db, crop_id=1, source_id=1)
    put_one(db, crop_id=1, source_id=2, month_ids=[3], percs=[100])
    put_one(db, crop_id=2, source_id=1, month_ids=[4], percs=[100])

    assert put_one(db, crop_id=1, source_id=1, month_ids=[9], percs=[40]) == {OUTCOME: OutcomeKind.UPDATED}

    assert schedule(rows_for(db, 1), 1) == {9: 40}
    assert schedule(rows_for(db, 1), 2) == {3: 100}
    assert schedule(rows_for(db, 2), 1) == {4: 100}

def test_put_one_records_modified_by(db):
    put_one(db)
    assert {r["modified_by"] for r in rows_for(db, 1)} == {USER}

def test_put_one_unknown_client_is_invalid_reference(db):
    result = svc.put_monthly_allocation_crop(db, 999, 2026, 1, 1, [1], [100], USER)
    assert result == {OUTCOME: OutcomeKind.INVALID_REFERENCE}

#   --- all-crops replacement -------------------------------------------------------------------------------------

def test_put_all_writes_the_same_schedule_to_every_given_crop(db):
    assert put_all(db, crop_ids=(1, 2), month_ids=[9, 10], percs=[25, 75]) == {OUTCOME: OutcomeKind.UPDATED}
    assert schedule(rows_for(db, 1)) == {9: 25, 10: 75}
    assert schedule(rows_for(db, 2)) == {9: 25, 10: 75}

def test_put_all_with_duplicate_crop_ids_is_harmless(db):
    assert put_all(db, crop_ids=(1, 1), month_ids=[5], percs=[60]) == {OUTCOME: OutcomeKind.UPDATED}
    assert schedule(rows_for(db, 1)) == {5: 60}

def test_put_all_with_no_crop_ids_writes_nothing(db):
    put_one(db, crop_id=1)
    before = rows_for(db, 1)
    assert put_all(db, crop_ids=()) == {OUTCOME: OutcomeKind.UPDATED}
    assert rows_for(db, 1) == before

@pytest.mark.parametrize("raiser, outcome", [
    (locked,       OutcomeKind.DATABASE_BUSY),
    (unrecognised, OutcomeKind.UNKNOWN),
])
def test_put_all_failure_on_second_crop_rolls_back_the_first(db, monkeypatch, raiser, outcome):
    put_one(db, crop_id=1, month_ids=[1], percs=[100])
    put_one(db, crop_id=2, month_ids=[2], percs=[100])
    before = {c: rows_for(db, c) for c in (1, 2)}

    real_insert = svc._post_monthly_allocation_crop
    calls = {"n": 0}

    def fail_on_second_crop(*a, **k):
        calls["n"] += 1
        if calls["n"] == 2:
            raiser()
        return real_insert(*a, **k)

    monkeypatch.setattr(svc, "_post_monthly_allocation_crop", fail_on_second_crop)
    arrange_translation(monkeypatch, raiser)

    assert put_all(db, crop_ids=(1, 2), month_ids=[9], percs=[50]) == {OUTCOME: outcome}
    assert calls["n"] == 2                      # the first crop really was written inside the transaction
    assert {c: rows_for(db, c) for c in (1, 2)} == before

def test_put_one_failure_after_delete_rolls_back(db, monkeypatch):
    put_one(db, month_ids=[1], percs=[100])
    before = rows_for(db, 1)
    monkeypatch.setattr(svc, "_post_monthly_allocation_crop", locked)
    arrange_translation(monkeypatch, locked)
    assert put_one(db, month_ids=[9], percs=[50]) == {OUTCOME: OutcomeKind.DATABASE_BUSY}
    assert rows_for(db, 1) == before