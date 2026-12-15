# tests/forecast/inputs/qbo/test_qbo_batch_init_service.py

import sqlite3
import pytest

from app.conventions import BackendKeys, OutcomeKind
from app.db.sqlite_connection import unit_of_work
from app.forecast.inputs.qbo import service_init
from app.forecast.inputs.qbo.service_init import batch_init
from app.forecast.inputs.qbo.service import insert_config
from app.actuals.qbo.service import insert_qbo_actual
from app.forecast.inputs.monthly_allocation.service import insert_monthly_allocation
from tests.clients.helpers import insert_client

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT
VIOLATION = BackendKeys.VIOLATION_DETAIL

YEAR = 2026
DEFAULT_PERC_CHANGE = 2.5        # change to 2.5 if the spec default is restored
INIT_MEMO = "batch initialization"

#   --- helpers ---------------------------------------------------------------------------------------------------

@pytest.fixture
def client_ids(db_path):
    with unit_of_work(db_path) as conn:
        insert_client(conn, "Farm A")
        insert_client(conn, "Farm B")
    return 1, 2

def query(db_path, sql, params=()):
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in conn.execute(sql, params).fetchall()]
    finally:
        conn.close()

def counts(db_path):
    return tuple(
        query(db_path, f"SELECT COUNT(*) AS n FROM {t}")[0]["n"]
        for t in ("qbo_actuals", "qbo_configurations", "monthly_allocation")
    )

def init(db_path, source_ids, **overrides):
    args = dict(client_id=1, forecast_year=YEAR, source_ids=source_ids, modified_by="Initializer")
    args.update(overrides)
    return batch_init(db_path, **args)

def violating_ids(detail):
    """Flatten the violation detail into a set of source ids, whatever key or shape each table uses."""
    ids = set()
    for value in detail.values():
        ids.update(value if isinstance(value, (list, tuple, set)) else [value])
    return ids

#   --- request-level validation ----------------------------------------------------------------------------------

def test_empty_source_list_is_rejected_and_nothing_written(db_path, client_ids):
    assert init(db_path, [])[OUTCOME] == OutcomeKind.EMPTY_INPUT
    assert counts(db_path) == (0, 0, 0)

def test_repeated_source_in_request_is_rejected_and_nothing_written(db_path, client_ids):
    assert init(db_path, [1, 2, 1])[OUTCOME] == OutcomeKind.DUPLICATED
    assert counts(db_path) == (0, 0, 0)

#   --- what one initialization writes ----------------------------------------------------------------------------

def test_single_source_writes_one_actual_one_config_and_twelve_months(db_path, client_ids):
    out = init(db_path, [1])
    assert out[OUTCOME] == OutcomeKind.CREATED
    assert out[RESULT] == [1]
    assert counts(db_path) == (1, 1, 12)

def test_actual_is_zero_for_the_prior_fiscal_year(db_path, client_ids):
    init(db_path, [1])
    [actual] = query(db_path, "SELECT * FROM qbo_actuals")
    assert actual["fiscal_year"] == YEAR - 1
    assert actual["value"] == 0
    assert actual["memo"] == INIT_MEMO

def test_config_is_derived_default_in_revision_1(db_path, client_ids):
    init(db_path, [1])
    [config] = query(db_path, """
        SELECT c.*, r.revision_order
        FROM qbo_configurations c JOIN revisions r ON r.id = c.revision_id
    """)
    assert config["revision_order"] == 1
    assert config["forecast_year"] == YEAR
    assert config["perc_change"] == DEFAULT_PERC_CHANGE
    assert config["current_value"] is None
    assert config["memo"] == INIT_MEMO

def test_allocation_is_even_over_twelve_months_with_no_crop(db_path, client_ids):
    init(db_path, [1])
    rows = query(db_path, "SELECT * FROM monthly_allocation ORDER BY month_id")
    assert [r["month_id"] for r in rows] == list(range(1, 13))
    assert all(r["perc"] == pytest.approx(100 / 12) for r in rows)
    assert sum(r["perc"] for r in rows) == pytest.approx(100)
    assert all(r["crop_id"] is None for r in rows)

def test_identity_is_recorded_on_all_three_tables(db_path, client_ids):
    init(db_path, [1], modified_by="Someone")
    for table in ("qbo_actuals", "qbo_configurations", "monthly_allocation"):
        assert {r["modified_by"] for r in query(db_path, f"SELECT modified_by FROM {table}")} == {"Someone"}

def test_multiple_sources_each_get_their_own_rows(db_path, client_ids):
    out = init(db_path, [1, 2, 3])
    assert out[OUTCOME] == OutcomeKind.CREATED
    assert out[RESULT] == [1, 2, 3]
    assert counts(db_path) == (3, 3, 36)
    per_source = query(db_path, "SELECT source_id, COUNT(*) AS n FROM monthly_allocation GROUP BY source_id")
    assert {r["source_id"]: r["n"] for r in per_source} == {1: 12, 2: 12, 3: 12}

#   --- preflight: existing rows block the whole batch -------------------------------------------------------------

def test_existing_actual_blocks_batch_and_names_the_source(db_path, client_ids):
    insert_qbo_actual(db_path, client_id=1, fiscal_year=YEAR - 1, source_id=2, value=500, modified_by="x")
    before = counts(db_path)
    out = init(db_path, [1, 2, 3])
    assert out[OUTCOME] == OutcomeKind.EXCLUSIVITY_VIOLATION
    assert out[VIOLATION] == {"qbo_actual": [2]}
    assert counts(db_path) == before

def test_existing_config_blocks_batch_and_names_the_source(db_path, client_ids):
    insert_config(db_path, client_id=1, forecast_year=YEAR, source_id=3, revision_id=1,
                  perc_change=2.5, current_value=None, modified_by="x")
    before = counts(db_path)
    out = init(db_path, [1, 3])
    assert out[OUTCOME] == OutcomeKind.EXCLUSIVITY_VIOLATION
    assert out[VIOLATION] == {"qbo_config": [3]}
    assert counts(db_path) == before

def test_existing_allocation_blocks_batch_and_names_the_source(db_path, client_ids):
    insert_monthly_allocation(db_path, 1, YEAR, 2, [1], [100], "x")
    before = counts(db_path)
    out = init(db_path, [1, 2])
    assert out[OUTCOME] == OutcomeKind.EXCLUSIVITY_VIOLATION
    assert violating_ids(out[VIOLATION]) == {2}
    assert counts(db_path) == before

def test_initializing_the_same_sources_twice_is_rejected(db_path, client_ids):
    assert init(db_path, [1, 2])[OUTCOME] == OutcomeKind.CREATED
    before = counts(db_path)
    out = init(db_path, [2])
    assert out[OUTCOME] == OutcomeKind.EXCLUSIVITY_VIOLATION
    assert violating_ids(out[VIOLATION]) == {2}
    assert counts(db_path) == before

#   --- preflight: rows outside the scope do not block --------------------------------------------------------------

def test_actual_for_another_fiscal_year_does_not_block(db_path, client_ids):
    insert_qbo_actual(db_path, client_id=1, fiscal_year=YEAR, source_id=1, value=500, modified_by="x")
    assert init(db_path, [1])[OUTCOME] == OutcomeKind.CREATED

def test_rows_for_another_client_do_not_block(db_path, client_ids):
    assert init(db_path, [1], client_id=2)[OUTCOME] == OutcomeKind.CREATED
    assert init(db_path, [1], client_id=1)[OUTCOME] == OutcomeKind.CREATED

def test_crop_specific_allocation_does_not_block(db_path, client_ids):
    # The no-crop scope: a crop-plan schedule for the same source must not count as an existing QBO schedule.
    with unit_of_work(db_path) as conn:
        conn.execute(
            """INSERT INTO monthly_allocation (client_id, forecast_year, source_id, crop_id, month_id, perc, modified_by)
               VALUES (1, ?, 1, 1, 1, 100, 'x')""",
            (YEAR,),
        )
    assert init(db_path, [1])[OUTCOME] == OutcomeKind.CREATED

#   --- atomicity -------------------------------------------------------------------------------------------------

def test_invalid_source_in_batch_writes_nothing_for_valid_sources(db_path, client_ids):
    out = init(db_path, [1, 999])
    assert out[OUTCOME] == OutcomeKind.INVALID_REFERENCE
    assert counts(db_path) == (0, 0, 0)

def test_invalid_client_writes_nothing(db_path, client_ids):
    assert init(db_path, [1], client_id=999)[OUTCOME] == OutcomeKind.INVALID_REFERENCE
    assert counts(db_path) == (0, 0, 0)

def test_failure_partway_through_batch_rolls_back_everything(db_path, client_ids, monkeypatch):
    # The first source fully succeeds, then the second source's allocation insert fails.
    real = service_init._post_monthly_allocations_no_crop
    calls = {"n": 0}
    def fail_on_second(*args, **kwargs):
        calls["n"] += 1
        if calls["n"] == 2:
            raise sqlite3.OperationalError("simulated failure mid-batch")
        return real(*args, **kwargs)
    monkeypatch.setattr(service_init, "_post_monthly_allocations_no_crop", fail_on_second)
    out = init(db_path, [1, 2])
    assert out[OUTCOME] != OutcomeKind.CREATED
    assert counts(db_path) == (0, 0, 0)