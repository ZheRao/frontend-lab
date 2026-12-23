# tests/forecast/inputs/debt_schedule/test_debt_schedule_service.py

"""Service-level tests for the Debt Schedule system (Lab 10).

Database-backed: every test runs against a fresh SQLite database with the full
schema and seeded catalogs (sources, config_sources, revisions, forecast_years).

ADAPT before running (marked "ADAPT" below):
  - `db_path` fixture: assumed to come from conftest.py and to yield a fresh,
    seeded database path per test.
  - DEBT_SCHEDULE_CONFIG_SOURCE_ID: the seeded config_sources id of Debt Schedule.
  - _insert_client: the columns your `clients` table requires.
  - YEAR / OTHER_YEAR: forecast years that exist in the seeded `forecast_years`.
  - _insert_crop_allocation: the columns of `monthly_allocation`.
"""

import sqlite3

import pytest

from app.conventions import BackendKeys, OutcomeKind
from app.db.sqlite_connection import unit_of_work
from app.forecast.inputs.debt_schedule import service
from app.forecast.inputs.debt_schedule.service import DEBT_SOURCE_IDS
from app.forecast.inputs.monthly_allocation.service import (
    _post_monthly_allocations_no_crop,
)

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

CAPITAL = DEBT_SOURCE_IDS["capital_leases"]
EQUIPMENT = DEBT_SOURCE_IDS["equipment_debt"]
LAND = DEBT_SOURCE_IDS["land_building_debt"]
INTEREST = DEBT_SOURCE_IDS["interest_loans_leases"]
DEBT_IDS = tuple(DEBT_SOURCE_IDS.values())
DEBT_PLACEHOLDERS = ",".join("?" * len(DEBT_IDS))
SELECTABLE_DEBT_IDS = (CAPITAL, EQUIPMENT, LAND)

DEBT_SCHEDULE_CONFIG_SOURCE_ID = 4  # ADAPT: seeded config_sources id for Debt Schedule

YEAR = 2027        # ADAPT: must exist in forecast_years
OTHER_YEAR = 2028  # ADAPT: must exist in forecast_years

CENT = 0.01


# --- setup helpers -----------------------------------------------------------


def _insert_client(db_path, name):
    # ADAPT: match the NOT NULL columns of `clients`
    name_standardized = name.strip().lower().replace(" ", "_")
    with unit_of_work(db_path) as conn:
        cur = conn.execute(
            "INSERT INTO clients (name, name_standardized, fiscal_year_end, modified_by) VALUES (?, ?, ?, ?) RETURNING id",
            (name, name_standardized, 12, "test"),
        )
        return cur.fetchone()[0]


@pytest.fixture
def client_id(db_path):
    return _insert_client(db_path, "Debt Test Farm")


@pytest.fixture
def other_client_id(db_path):
    return _insert_client(db_path, "Neighbour Farm")


def _create(
    db_path,
    client_id,
    *,
    year=YEAR,
    source_id=EQUIPMENT,
    loan_name="Combine loan",
    memo=None,
    principal=0.0,
    rate=0.0,
    interest_included=True,
    month_ids=(3, 9),
    amounts=(1000.0, 3000.0),
    modified_by="tester",
):
    return service.post_debt_schedule(
        db_path, client_id, year, source_id, loan_name, memo,
        principal, rate, interest_included, modified_by,
        list(month_ids), list(amounts),
    )


def _update(
    db_path,
    client_id,
    loan_id,
    *,
    year=YEAR,
    source_id=EQUIPMENT,
    loan_name="Combine loan",
    memo=None,
    principal=0.0,
    rate=0.0,
    interest_included=True,
    month_ids=(3, 9),
    amounts=(1000.0, 3000.0),
    modified_by="tester",
):
    return service.patch_debt_schedule(
        db_path, client_id, year, loan_id, source_id, loan_name, memo,
        principal, rate, interest_included, modified_by,
        list(month_ids), list(amounts),
    )


def _created_loan_id(result):
    # The new loan has the highest loan_id in the scope (AUTOINCREMENT),
    # whatever order the loans come back in.
    assert result[OUTCOME] == OutcomeKind.CREATED
    return max(loan["loan_id"] for loan in result[RESULT]["loans"])


def _query(db_path, sql, params=()):
    conn = sqlite3.connect(db_path)
    try:
        return conn.execute(sql, params).fetchall()
    finally:
        conn.close()


def _revision_id(db_path, revision_order):
    return _query(
        db_path, "SELECT id FROM revisions WHERE revision_order = ?", (revision_order,)
    )[0][0]


def _non_debt_source_id(db_path):
    return _query(
        db_path,
        "SELECT id FROM sources WHERE config_source_id != ? ORDER BY id LIMIT 1",
        (DEBT_SCHEDULE_CONFIG_SOURCE_ID,),
    )[0][0]


def _debt_qbo_rows(db_path, client_id, year=YEAR):
    """{source_id: [(revision_order, current_value, memo, modified_by), ...]}"""
    rows = _query(
        db_path,
        f"""
        SELECT q.source_id, r.revision_order, q.current_value, q.memo, q.modified_by
        FROM qbo_configurations AS q
        JOIN revisions AS r ON r.id = q.revision_id
        WHERE q.client_id = ? AND q.forecast_year = ?
          AND q.source_id IN ({DEBT_PLACEHOLDERS})
        ORDER BY q.source_id, r.revision_order
        """,
        (client_id, year, *DEBT_IDS),
    )
    out = {}
    for source_id, rev_order, value, memo, modified_by in rows:
        out.setdefault(source_id, []).append((rev_order, value, memo, modified_by))
    return out


def _debt_allocations(db_path, client_id, year=YEAR):
    """{source_id: {month_id: perc}} for no-crop rows of debt sources."""
    rows = _query(
        db_path,
        f"""
        SELECT source_id, month_id, perc
        FROM monthly_allocation
        WHERE client_id = ? AND forecast_year = ? AND crop_id IS NULL
          AND source_id IN ({DEBT_PLACEHOLDERS})
        """,
        (client_id, year, *DEBT_IDS),
    )
    out = {}
    for source_id, month_id, perc in rows:
        out.setdefault(source_id, {})[month_id] = perc
    return out


def _snapshot(db_path):
    tables = ["debt_schedule", "debt_schedule_payments", "qbo_configurations", "monthly_allocation"]
    return {t: _query(db_path, f"SELECT * FROM {t} ORDER BY rowid") for t in tables}


def _loan_count(db_path):
    return _query(db_path, "SELECT COUNT(*) FROM debt_schedule")[0][0]


# --- catalog integrity -------------------------------------------------------


def test_debt_source_ids_match_seeded_names_and_config_source(db_path):
    rows = _query(
        db_path,
        f"SELECT id, name_standardized, config_source_id FROM sources "
        f"WHERE id IN ({DEBT_PLACEHOLDERS})",
        DEBT_IDS,
    )
    by_id = {r[0]: (r[1], r[2]) for r in rows}

    assert set(by_id) == set(DEBT_IDS)
    for key, source_id in DEBT_SOURCE_IDS.items():
        assert by_id[source_id] == (key, DEBT_SCHEDULE_CONFIG_SOURCE_ID)


def test_debt_config_source_owns_exactly_the_debt_source_ids(db_path):
    rows = _query(
        db_path,
        "SELECT id FROM sources WHERE config_source_id = ?",
        (DEBT_SCHEDULE_CONFIG_SOURCE_ID,),
    )
    assert {r[0] for r in rows} == set(DEBT_IDS)


def test_reserved_interest_source_is_debt_owned_but_not_selectable(db_path, client_id):
    assert INTEREST in DEBT_IDS

    result = _create(db_path, client_id, source_id=INTEREST)

    assert result[OUTCOME] == OutcomeKind.INVALID_REFERENCE
    assert _loan_count(db_path) == 0


@pytest.mark.parametrize("source_id", SELECTABLE_DEBT_IDS)
def test_each_selectable_debt_source_accepts_loans(db_path, client_id, source_id):
    result = _create(db_path, client_id, source_id=source_id)
    assert result[OUTCOME] == OutcomeKind.CREATED


def test_revision_1_is_seeded_exactly_once(db_path):
    rows = _query(db_path, "SELECT COUNT(*) FROM revisions WHERE revision_order = 1")
    assert rows[0][0] == 1


# --- preflight validation ----------------------------------------------------

INVALID_PAYLOADS = [
    pytest.param(dict(month_ids=(3, 9), amounts=(1000.0,)), OutcomeKind.DIFF_PAIRED_ARRAY_LEN, id="months_amounts_length"),
    pytest.param(dict(month_ids=(3, 3), amounts=(1.0, 2.0)), OutcomeKind.INVALID_VALUE, id="duplicate_month"),
    pytest.param(dict(month_ids=(0,), amounts=(1.0,)), OutcomeKind.INVALID_VALUE, id="month_zero"),
    pytest.param(dict(month_ids=(13,), amounts=(1.0,)), OutcomeKind.INVALID_VALUE, id="month_thirteen"),
    pytest.param(dict(month_ids=(3,), amounts=(0.0,)), OutcomeKind.INVALID_VALUE, id="zero_amount"),
    pytest.param(dict(month_ids=(3,), amounts=(-5.0,)), OutcomeKind.INVALID_VALUE, id="negative_amount"),
    pytest.param(dict(interest_included=True, month_ids=(), amounts=()), OutcomeKind.INVALID_VALUE, id="interest_included_without_payments"),
    pytest.param(dict(principal=-1.0), OutcomeKind.INVALID_VALUE, id="negative_principal"),
    pytest.param(dict(rate=-0.01), OutcomeKind.INVALID_PERC, id="negative_rate"),
    pytest.param(dict(rate=100.01), OutcomeKind.INVALID_PERC, id="rate_above_100"),
    pytest.param(dict(loan_name="   "), OutcomeKind.INVALID_NAME, id="blank_name"),
]


@pytest.mark.parametrize("overrides, expected", INVALID_PAYLOADS)
def test_create_rejects_invalid_payload_and_persists_nothing(db_path, client_id, overrides, expected):
    before = _snapshot(db_path)

    result = _create(db_path, client_id, **overrides)

    assert result == {OUTCOME: expected}
    assert _snapshot(db_path) == before


@pytest.mark.parametrize("overrides, expected", INVALID_PAYLOADS)
def test_update_rejects_invalid_payload_and_changes_nothing(db_path, client_id, overrides, expected):
    loan_id = _created_loan_id(_create(db_path, client_id))
    before = _snapshot(db_path)

    result = _update(db_path, client_id, loan_id, **overrides)

    assert result == {OUTCOME: expected}
    assert _snapshot(db_path) == before


def test_create_rejects_non_debt_source(db_path, client_id):
    result = _create(db_path, client_id, source_id=_non_debt_source_id(db_path))

    assert result == {OUTCOME: OutcomeKind.INVALID_REFERENCE}
    assert _loan_count(db_path) == 0


@pytest.mark.parametrize(
    "overrides",
    [
        pytest.param(dict(rate=0.0), id="rate_zero"),
        pytest.param(dict(rate=100.0), id="rate_hundred"),
        pytest.param(dict(principal=0.0, interest_included=False), id="principal_zero"),
        pytest.param(dict(interest_included=False, month_ids=(), amounts=()), id="interest_only_without_payments"),
    ],
)
def test_create_accepts_boundary_values(db_path, client_id, overrides):
    result = _create(db_path, client_id, **overrides)
    assert result[OUTCOME] == OutcomeKind.CREATED


# --- create ------------------------------------------------------------------


def test_create_persists_loan_and_payments(db_path, client_id):
    result = _create(
        db_path, client_id, loan_name="Quad tractor", memo="JD 9R",
        principal=250000.0, rate=6.5, interest_included=True,
        month_ids=(3, 9), amounts=(1000.0, 3000.0),
    )

    loan = result[RESULT]["loans"][0]
    assert loan["loan_name"] == "Quad tractor"
    assert loan["memo"] == "JD 9R"
    assert loan["source_id"] == EQUIPMENT
    assert loan["principal_outstanding"] == 250000.0
    assert loan["interest_rate"] == 6.5
    assert bool(loan["interest_included"]) is True
    assert loan["payments"] == {"3": 1000.0, "9": 3000.0}

    payments = _query(
        db_path,
        "SELECT month_id, amount, modified_by FROM debt_schedule_payments WHERE loan_id = ? ORDER BY month_id",
        (loan["loan_id"],),
    )
    assert payments == [(3, 1000.0, "tester"), (9, 3000.0, "tester")]


def test_create_writes_revision_1_projection_and_allocation(db_path, client_id):
    _create(db_path, client_id, month_ids=(3, 9), amounts=(1000.0, 3000.0))

    assert _debt_qbo_rows(db_path, client_id) == {
        EQUIPMENT: [(1, 4000.0, "Auto inserted by Debt Schedule System", "system")]
    }
    allocations = _debt_allocations(db_path, client_id)
    assert set(allocations) == {EQUIPMENT}
    assert allocations[EQUIPMENT] == {3: pytest.approx(25.0), 9: pytest.approx(75.0)}


def test_create_interest_only_loan_allocates_interest_evenly(db_path, client_id):
    result = _create(
        db_path, client_id, principal=100000.0, rate=6.5,
        interest_included=False, month_ids=(), amounts=(),
    )

    qbo = _debt_qbo_rows(db_path, client_id)
    assert set(qbo) == {INTEREST}
    assert qbo[INTEREST][0][:2] == (1, pytest.approx(6500.0))

    allocations = _debt_allocations(db_path, client_id)
    assert set(allocations) == {INTEREST}
    assert sorted(allocations[INTEREST]) == list(range(1, 13))
    for perc in allocations[INTEREST].values():
        assert perc == pytest.approx(100 / 12)

    assert result[RESULT]["summary"]["unaccounted_interest"] == pytest.approx(6500.0)
    assert result[RESULT]["summary"]["total_scheduled_payments"] == 0


def test_create_aggregates_loans_on_same_source_and_month(db_path, client_id):
    _create(db_path, client_id, loan_name="Loan A", month_ids=(3,), amounts=(500.0,))
    _create(db_path, client_id, loan_name="Loan B", month_ids=(3,), amounts=(1500.0,))

    assert _debt_qbo_rows(db_path, client_id)[EQUIPMENT][0][1] == pytest.approx(2000.0)
    assert _debt_allocations(db_path, client_id)[EQUIPMENT] == {3: pytest.approx(100.0)}


def test_create_keeps_sources_separate(db_path, client_id):
    _create(db_path, client_id, source_id=EQUIPMENT, month_ids=(1,), amounts=(1000.0,))
    _create(db_path, client_id, source_id=LAND, month_ids=(6,), amounts=(4000.0,))

    qbo = _debt_qbo_rows(db_path, client_id)
    assert qbo[EQUIPMENT][0][1] == pytest.approx(1000.0)
    assert qbo[LAND][0][1] == pytest.approx(4000.0)

    allocations = _debt_allocations(db_path, client_id)
    assert allocations[EQUIPMENT] == {1: pytest.approx(100.0)}
    assert allocations[LAND] == {6: pytest.approx(100.0)}


def test_interest_included_loan_adds_no_interest(db_path, client_id):
    _create(db_path, client_id, principal=100000.0, rate=6.5, interest_included=True)

    assert INTEREST not in _debt_qbo_rows(db_path, client_id)
    assert INTEREST not in _debt_allocations(db_path, client_id)


def test_zero_rate_produces_no_interest_rows(db_path, client_id):
    _create(db_path, client_id, principal=100000.0, rate=0.0, interest_included=False)

    assert INTEREST not in _debt_qbo_rows(db_path, client_id)
    assert INTEREST not in _debt_allocations(db_path, client_id)


def test_interest_sums_across_loans(db_path, client_id):
    _create(db_path, client_id, principal=100000.0, rate=6.5, interest_included=False)  # 6,500
    _create(db_path, client_id, principal=50000.0, rate=3.0, interest_included=False)   # 1,500

    qbo = _debt_qbo_rows(db_path, client_id)
    assert len(qbo[INTEREST]) == 1
    assert qbo[INTEREST][0][1] == pytest.approx(8000.0)


def test_allocation_reconstructs_payments_within_one_cent(db_path, client_id):
    amounts = (333.33, 333.33, 333.34)
    month_ids = (2, 5, 11)
    _create(db_path, client_id, month_ids=month_ids, amounts=amounts)

    total = _debt_qbo_rows(db_path, client_id)[EQUIPMENT][0][1]
    allocations = _debt_allocations(db_path, client_id)[EQUIPMENT]

    assert total == pytest.approx(1000.0)
    for month_id, amount in zip(month_ids, amounts):
        assert abs(total * allocations[month_id] / 100 - amount) <= CENT


def test_create_with_unknown_client_rolls_back(db_path):
    before = _snapshot(db_path)

    result = _create(db_path, 999999)

    assert result == {OUTCOME: OutcomeKind.INVALID_REFERENCE}
    assert _snapshot(db_path) == before


def test_create_returns_post_mutation_dataset(db_path, client_id):
    _create(db_path, client_id, loan_name="Existing", month_ids=(1,), amounts=(100.0,))

    result = _create(db_path, client_id, loan_name="New", month_ids=(2,), amounts=(200.0,))

    listed = service.list_debt_schedules(db_path, client_id, YEAR)
    assert result[RESULT] == listed[RESULT]
    assert [loan["loan_name"] for loan in result[RESULT]["loans"]] == ["New", "Existing"]


# --- update (full replacement) -----------------------------------------------


def test_update_replaces_payments_fully(db_path, client_id):
    loan_id = _created_loan_id(_create(db_path, client_id, month_ids=(3, 9), amounts=(1000.0, 3000.0)))

    result = _update(db_path, client_id, loan_id, month_ids=(6,), amounts=(2500.0,))

    assert result[OUTCOME] == OutcomeKind.UPDATED
    assert result[RESULT]["loans"][0]["payments"] == {"6": 2500.0}
    assert _query(
        db_path, "SELECT month_id, amount FROM debt_schedule_payments WHERE loan_id = ?", (loan_id,)
    ) == [(6, 2500.0)]
    assert _debt_qbo_rows(db_path, client_id)[EQUIPMENT][0][1] == pytest.approx(2500.0)
    assert _debt_allocations(db_path, client_id)[EQUIPMENT] == {6: pytest.approx(100.0)}


def test_update_replaces_every_loan_field(db_path, client_id):
    loan_id = _created_loan_id(
        _create(db_path, client_id, loan_name="Old", memo="old memo", principal=1.0, rate=1.0)
    )

    _update(
        db_path, client_id, loan_id, source_id=LAND, loan_name="New", memo=None,
        principal=2.0, rate=2.0, interest_included=False, modified_by="editor",
        month_ids=(4,), amounts=(10.0,),
    )

    row = _query(
        db_path,
        """SELECT client_id, forecast_year, source_id, loan_name, memo, principal_outstanding,
                  interest_rate, interest_included, modified_by
           FROM debt_schedule WHERE loan_id = ?""",
        (loan_id,),
    )[0]
    assert row == (client_id, YEAR, LAND, "New", None, 2.0, 2.0, 0, "editor")


def test_update_moving_source_removes_old_source_rows(db_path, client_id):
    loan_id = _created_loan_id(_create(db_path, client_id, source_id=EQUIPMENT))

    _update(db_path, client_id, loan_id, source_id=CAPITAL)

    qbo = _debt_qbo_rows(db_path, client_id)
    allocations = _debt_allocations(db_path, client_id)
    assert EQUIPMENT not in qbo and EQUIPMENT not in allocations
    assert qbo[CAPITAL][0][1] == pytest.approx(4000.0)
    assert set(allocations[CAPITAL]) == {3, 9}


def test_update_to_interest_included_removes_interest_rows(db_path, client_id):
    loan_id = _created_loan_id(
        _create(db_path, client_id, principal=100000.0, rate=6.5, interest_included=False)
    )
    assert INTEREST in _debt_qbo_rows(db_path, client_id)

    _update(db_path, client_id, loan_id, principal=100000.0, rate=6.5, interest_included=True)

    assert INTEREST not in _debt_qbo_rows(db_path, client_id)
    assert INTEREST not in _debt_allocations(db_path, client_id)


def test_update_with_no_payments_when_interest_not_included(db_path, client_id):
    loan_id = _created_loan_id(_create(db_path, client_id))

    result = _update(
        db_path, client_id, loan_id, principal=10000.0, rate=5.0,
        interest_included=False, month_ids=(), amounts=(),
    )

    assert result[OUTCOME] == OutcomeKind.UPDATED
    assert _query(db_path, "SELECT COUNT(*) FROM debt_schedule_payments WHERE loan_id = ?", (loan_id,))[0][0] == 0
    assert set(_debt_qbo_rows(db_path, client_id)) == {INTEREST}


def test_update_missing_loan_is_not_found_and_changes_nothing(db_path, client_id):
    _create(db_path, client_id)
    before = _snapshot(db_path)

    result = _update(db_path, client_id, 999999)

    assert result == {OUTCOME: OutcomeKind.NOT_FOUND}
    assert _snapshot(db_path) == before


@pytest.mark.parametrize("wrong_scope", ["other_client", "other_year"])
def test_update_outside_scope_is_not_found_and_changes_nothing(db_path, client_id, other_client_id, wrong_scope):
    loan_id = _created_loan_id(_create(db_path, client_id))
    before = _snapshot(db_path)

    if wrong_scope == "other_client":
        result = _update(db_path, other_client_id, loan_id, source_id=LAND)
    else:
        result = _update(db_path, client_id, loan_id, year=OTHER_YEAR, source_id=LAND)

    assert result == {OUTCOME: OutcomeKind.NOT_FOUND}
    assert _snapshot(db_path) == before


# --- delete ------------------------------------------------------------------


def test_delete_last_loan_removes_payments_and_all_derived_rows(db_path, client_id):
    loan_id = _created_loan_id(
        _create(db_path, client_id, principal=100000.0, rate=6.5, interest_included=False)
    )

    result = service.delete_debt_schedule(db_path, client_id, YEAR, loan_id)

    assert result[OUTCOME] == OutcomeKind.DELETED
    assert result[RESULT]["loans"] == []
    assert _query(db_path, "SELECT COUNT(*) FROM debt_schedule_payments WHERE loan_id = ?", (loan_id,))[0][0] == 0
    assert _debt_qbo_rows(db_path, client_id) == {}
    assert _debt_allocations(db_path, client_id) == {}


def test_delete_one_of_two_loans_recomputes_source_total(db_path, client_id):
    first = _created_loan_id(_create(db_path, client_id, month_ids=(3,), amounts=(1000.0,)))
    _create(db_path, client_id, month_ids=(9,), amounts=(3000.0,))

    service.delete_debt_schedule(db_path, client_id, YEAR, first)

    assert _debt_qbo_rows(db_path, client_id)[EQUIPMENT][0][1] == pytest.approx(3000.0)
    assert _debt_allocations(db_path, client_id)[EQUIPMENT] == {9: pytest.approx(100.0)}


def test_delete_missing_loan_is_not_found_and_changes_nothing(db_path, client_id):
    _create(db_path, client_id)
    before = _snapshot(db_path)

    result = service.delete_debt_schedule(db_path, client_id, YEAR, 999999)

    assert result == {OUTCOME: OutcomeKind.NOT_FOUND}
    assert _snapshot(db_path) == before


@pytest.mark.parametrize("wrong_scope", ["other_client", "other_year"])
def test_delete_outside_scope_is_not_found_and_changes_nothing(db_path, client_id, other_client_id, wrong_scope):
    loan_id = _created_loan_id(_create(db_path, client_id))
    before = _snapshot(db_path)

    if wrong_scope == "other_client":
        result = service.delete_debt_schedule(db_path, other_client_id, YEAR, loan_id)
    else:
        result = service.delete_debt_schedule(db_path, client_id, OTHER_YEAR, loan_id)

    assert result == {OUTCOME: OutcomeKind.NOT_FOUND}
    assert _snapshot(db_path) == before


# --- retrieve ----------------------------------------------------------------


def test_list_empty_scope_returns_empty_dataset(db_path, client_id):
    result = service.list_debt_schedules(db_path, client_id, YEAR)

    assert result[OUTCOME] == OutcomeKind.REFRESHED
    assert result[RESULT] == {
        "client_id": client_id,
        "forecast_year": YEAR,
        "loans": [],
        "summary": {"total_scheduled_payments": 0, "unaccounted_interest": 0},
    }


def test_list_orders_loans_by_principal_then_loan_id_and_keys_payments_by_month(db_path, client_id):
    small = _created_loan_id(_create(db_path, client_id, loan_name="Small", principal=100.0, month_ids=(9, 3), amounts=(30.0, 10.0)))
    big_older = _created_loan_id(_create(db_path, client_id, loan_name="Big older", principal=500.0, month_ids=(1,), amounts=(5.0,)))
    big_newer = _created_loan_id(_create(db_path, client_id, loan_name="Big newer", principal=500.0, month_ids=(2,), amounts=(5.0,)))

    loans = service.list_debt_schedules(db_path, client_id, YEAR)[RESULT]["loans"]

    # principal descending; equal principals by loan_id descending
    assert [loan["loan_id"] for loan in loans] == [big_newer, big_older, small]
    assert loans[2]["payments"] == {"3": 10.0, "9": 30.0}


def test_list_summary_totals_payments_and_unaccounted_interest(db_path, client_id):
    _create(db_path, client_id, month_ids=(3, 9), amounts=(1000.0, 3000.0), principal=50000.0, rate=4.0, interest_included=True)
    _create(db_path, client_id, source_id=LAND, month_ids=(6,), amounts=(500.0,), principal=100000.0, rate=6.5, interest_included=False)

    summary = service.list_debt_schedules(db_path, client_id, YEAR)[RESULT]["summary"]

    assert summary["total_scheduled_payments"] == pytest.approx(4500.0)
    assert summary["unaccounted_interest"] == pytest.approx(6500.0)


def test_list_interest_matches_persisted_interest_projection(db_path, client_id):
    _create(db_path, client_id, principal=100000.0, rate=6.5, interest_included=False)

    summary = service.list_debt_schedules(db_path, client_id, YEAR)[RESULT]["summary"]

    assert summary["unaccounted_interest"] == pytest.approx(_debt_qbo_rows(db_path, client_id)[INTEREST][0][1])


# --- isolation ---------------------------------------------------------------


def _scope_state(db_path, client_id, year):
    return (
        _query(db_path, "SELECT * FROM debt_schedule WHERE client_id = ? AND forecast_year = ? ORDER BY loan_id", (client_id, year)),
        _debt_qbo_rows(db_path, client_id, year),
        _debt_allocations(db_path, client_id, year),
    )


def test_write_leaves_other_client_and_other_year_untouched(db_path, client_id, other_client_id):
    _create(db_path, other_client_id, month_ids=(2,), amounts=(200.0,))
    _create(db_path, client_id, year=OTHER_YEAR, month_ids=(4,), amounts=(400.0,))
    other_client_before = _scope_state(db_path, other_client_id, YEAR)
    other_year_before = _scope_state(db_path, client_id, OTHER_YEAR)

    loan_id = _created_loan_id(_create(db_path, client_id))
    _update(db_path, client_id, loan_id, source_id=LAND)
    service.delete_debt_schedule(db_path, client_id, YEAR, loan_id)

    assert _scope_state(db_path, other_client_id, YEAR) == other_client_before
    assert _scope_state(db_path, client_id, OTHER_YEAR) == other_year_before


def test_write_leaves_non_debt_qbo_and_allocation_rows_untouched(db_path, client_id):
    non_debt = _non_debt_source_id(db_path)
    with unit_of_work(db_path) as conn:
        conn.execute(
            """INSERT INTO qbo_configurations
               (client_id, forecast_year, source_id, revision_id, current_value, memo, modified_by)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (client_id, YEAR, non_debt, _revision_id(db_path, 1), 500.0, "qbo", "tester"),
        )
        _post_monthly_allocations_no_crop(conn, client_id, YEAR, non_debt, [1, 2], [50.0, 50.0], "tester")

    def non_debt_rows():
        return (
            _query(db_path, "SELECT * FROM qbo_configurations WHERE source_id = ? ORDER BY rowid", (non_debt,)),
            _query(db_path, "SELECT * FROM monthly_allocation WHERE source_id = ? ORDER BY rowid", (non_debt,)),
        )

    before = non_debt_rows()

    _create(db_path, client_id, principal=100000.0, rate=6.5, interest_included=False)

    assert non_debt_rows() == before


def _insert_crop_allocation(db_path, client_id, source_id):
    # ADAPT: match monthly_allocation's columns. Foreign keys are off on this raw
    # connection so the test needs no crop plan; crop_id 999 is a placeholder.
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            """INSERT INTO monthly_allocation
               (client_id, forecast_year, source_id, month_id, perc, crop_id, modified_by)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (client_id, YEAR, source_id, 5, 100.0, 999, "tester"),
        )
        conn.commit()
    finally:
        conn.close()


def test_write_leaves_crop_allocations_untouched(db_path, client_id):
    _insert_crop_allocation(db_path, client_id, EQUIPMENT)
    crop_rows = "SELECT * FROM monthly_allocation WHERE crop_id IS NOT NULL ORDER BY rowid"
    before = _query(db_path, crop_rows)

    loan_id = _created_loan_id(_create(db_path, client_id))
    service.delete_debt_schedule(db_path, client_id, YEAR, loan_id)

    assert _query(db_path, crop_rows) == before


def test_consolidation_removes_debt_rows_in_every_revision(db_path, client_id):
    with unit_of_work(db_path) as conn:
        conn.execute(
            """INSERT INTO qbo_configurations
               (client_id, forecast_year, source_id, revision_id, current_value, memo, modified_by)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (client_id, YEAR, EQUIPMENT, _revision_id(db_path, 3), 99.0, "stray", "tester"),
        )

    _create(db_path, client_id, month_ids=(3,), amounts=(1000.0,))

    assert _debt_qbo_rows(db_path, client_id)[EQUIPMENT] == [
        (1, 1000.0, "Auto inserted by Debt Schedule System", "system")
    ]


# --- rollback ----------------------------------------------------------------


def test_consolidation_outcome_rolls_back_create(db_path, client_id, monkeypatch):
    before = _snapshot(db_path)
    monkeypatch.setattr(
        service, "_post_qbo_debt_sources",
        lambda *args, **kwargs: {OUTCOME: OutcomeKind.INVALID_REFERENCE},
    )

    result = _create(db_path, client_id)

    assert result == {OUTCOME: OutcomeKind.INVALID_REFERENCE}
    assert _snapshot(db_path) == before


def _raise_injected(*args, **kwargs):
    raise sqlite3.OperationalError("injected failure")


def test_sql_error_during_consolidation_rolls_back_create(db_path, client_id, monkeypatch):
    before = _snapshot(db_path)
    monkeypatch.setattr(service, "_post_allocation_debt_sources", _raise_injected)

    result = _create(db_path, client_id)

    assert result == {OUTCOME: OutcomeKind.UNKNOWN}
    assert _snapshot(db_path) == before


def test_sql_error_during_consolidation_rolls_back_update(db_path, client_id, monkeypatch):
    loan_id = _created_loan_id(_create(db_path, client_id))
    before = _snapshot(db_path)
    monkeypatch.setattr(service, "_post_allocation_debt_sources", _raise_injected)

    result = _update(db_path, client_id, loan_id, source_id=LAND, month_ids=(6,), amounts=(1.0,))

    assert result == {OUTCOME: OutcomeKind.UNKNOWN}
    assert _snapshot(db_path) == before


def test_sql_error_during_consolidation_rolls_back_delete(db_path, client_id, monkeypatch):
    loan_id = _created_loan_id(_create(db_path, client_id))
    before = _snapshot(db_path)
    monkeypatch.setattr(service, "_post_allocation_debt_sources", _raise_injected)

    result = service.delete_debt_schedule(db_path, client_id, YEAR, loan_id)

    assert result == {OUTCOME: OutcomeKind.UNKNOWN}
    assert _snapshot(db_path) == before