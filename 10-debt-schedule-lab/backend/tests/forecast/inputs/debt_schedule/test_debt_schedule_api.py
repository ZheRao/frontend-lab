# tests/forecast/inputs/debt_schedule/test_debt_schedule_api.py

"""API tests for the Debt Schedule router (Lab 10).

The service is covered by test_debt_schedule_service.py. These tests check what the
router adds: paths, status codes, error bodies, response shape, and that the
signed-in user is passed through as modified_by.

Most tests run the real service against a fresh, seeded database. Outcomes that are
hard to trigger for real (busy, duplicated, unexpected) are forced by replacing the
service function inside the router module.

ADAPT before running:
  - `from app.main import app`: the module that builds your FastAPI app.
  - `db_path` fixture: assumed to come from conftest.py (fresh, seeded database).
  - _insert_client: the NOT NULL columns of `clients`.
  - YEAR / OTHER_YEAR: forecast years that exist in the seeded `forecast_years`.
  - Error bodies are assumed to be FastAPI's default {"detail": {...}} shape.
"""

import sqlite3

import pytest
from fastapi.testclient import TestClient

import app.config as config
import app.forecast.inputs.debt_schedule.router as debt_router
from app.conventions import BackendKeys, OutcomeKind
from app.db.sqlite_connection import unit_of_work
from app.forecast.inputs.debt_schedule.service import DEBT_SOURCE_IDS
from app.identity import current_user
from app.main import app  # ADAPT

OUTCOME = BackendKeys.OUTCOME

BASE = "/forecast/inputs"
EQUIPMENT = DEBT_SOURCE_IDS["equipment_debt"]
LAND = DEBT_SOURCE_IDS["land_building_debt"]
INTEREST = DEBT_SOURCE_IDS["interest_loans_leases"]

YEAR = 2027        # ADAPT
OTHER_YEAR = 2028  # ADAPT

API_USER = "api-tester"


# --- setup -------------------------------------------------------------------


@pytest.fixture
def api(db_path, monkeypatch):
    monkeypatch.setattr(config, "DB_PATH", db_path)
    app.dependency_overrides[current_user] = lambda: API_USER
    # raise_server_exceptions=False lets the tests see the 500 a RuntimeError becomes
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client
    app.dependency_overrides.pop(current_user, None)


@pytest.fixture
def client_id(db_path):
    # ADAPT: match the NOT NULL columns of `clients`
    with unit_of_work(db_path) as conn:
        cur = conn.execute(
            """INSERT INTO clients (name, name_standardized, fiscal_year_end, modified_by)
               VALUES (?, ?, ?, ?) RETURNING id""",
            ("Api Test Farm", "api_test_farm", 12, "tester"),
        )
        return cur.fetchone()[0]


def _post_body(client_id, **overrides):
    body = {
        "client_id": client_id,
        "forecast_year": YEAR,
        "source_id": EQUIPMENT,
        "loan_name": "Combine loan",
        "memo": None,
        "principal_outstanding": 100000.0,
        "interest_rate": 6.5,
        "interest_included": False,
        "month_ids": [3, 9],
        "amounts": [1000.0, 3000.0],
    }
    body.update(overrides)
    return body


def _patch_body(**overrides):
    body = {
        "source_id": LAND,
        "loan_name": "Renamed loan",
        "memo": "updated",
        "principal_outstanding": 50000.0,
        "interest_rate": 4.0,
        "interest_included": True,
        "month_ids": [6],
        "amounts": [2500.0],
    }
    body.update(overrides)
    return body


def _create_loan(api, client_id, **overrides):
    resp = api.post(f"{BASE}/debt-schedules", json=_post_body(client_id, **overrides))
    assert resp.status_code == 201
    return max(loan["loan_id"] for loan in resp.json()["loans"])


def _modified_by(db_path, loan_id):
    conn = sqlite3.connect(db_path)
    try:
        return conn.execute(
            "SELECT modified_by FROM debt_schedule WHERE loan_id = ?", (loan_id,)
        ).fetchone()[0]
    finally:
        conn.close()


def _force_outcome(monkeypatch, function_name, outcome):
    monkeypatch.setattr(debt_router, function_name, lambda *args, **kwargs: {OUTCOME: outcome})


# --- GET /debt-schedules/{client_id}/{forecast_year} -------------------------


def test_get_empty_scope_returns_200_and_empty_dataset(api, client_id):
    resp = api.get(f"{BASE}/debt-schedules/{client_id}/{YEAR}")

    assert resp.status_code == 200
    assert resp.json() == {
        "client_id": client_id,
        "forecast_year": YEAR,
        "loans": [],
        "summary": {"total_scheduled_payments": 0, "unaccounted_interest": 0},
    }


def test_get_returns_loans_in_response_shape(api, client_id):
    loan_id = _create_loan(api, client_id)

    resp = api.get(f"{BASE}/debt-schedules/{client_id}/{YEAR}")

    assert resp.status_code == 200
    loan = resp.json()["loans"][0]
    assert loan == {
        "loan_id": loan_id,
        "source_id": EQUIPMENT,
        "loan_name": "Combine loan",
        "memo": None,
        "principal_outstanding": 100000.0,
        "interest_rate": 6.5,
        "interest_included": False,
        "payments": {"3": 1000.0, "9": 3000.0},
    }
    assert resp.json()["summary"] == {
        "total_scheduled_payments": 4000.0,
        "unaccounted_interest": pytest.approx(6500.0),
    }


def test_get_busy_returns_503(api, client_id, monkeypatch):
    _force_outcome(monkeypatch, "list_debt_schedules", OutcomeKind.DATABASE_BUSY)

    resp = api.get(f"{BASE}/debt-schedules/{client_id}/{YEAR}")

    assert resp.status_code == 503
    assert resp.json()["detail"]["code"] == "SERVICE_BUSY"


def test_get_unexpected_outcome_returns_500(api, client_id, monkeypatch):
    _force_outcome(monkeypatch, "list_debt_schedules", OutcomeKind.UNKNOWN)

    resp = api.get(f"{BASE}/debt-schedules/{client_id}/{YEAR}")

    assert resp.status_code == 500


# --- POST /debt-schedules ----------------------------------------------------


def test_post_returns_201_with_post_mutation_dataset(api, client_id):
    resp = api.post(f"{BASE}/debt-schedules", json=_post_body(client_id))

    assert resp.status_code == 201
    body = resp.json()
    assert body["client_id"] == client_id
    assert body["forecast_year"] == YEAR
    assert [loan["loan_name"] for loan in body["loans"]] == ["Combine loan"]
    assert body == api.get(f"{BASE}/debt-schedules/{client_id}/{YEAR}").json()


def test_post_records_current_user_as_modified_by(api, client_id, db_path):
    loan_id = _create_loan(api, client_id)

    assert _modified_by(db_path, loan_id) == API_USER


@pytest.mark.parametrize(
    "overrides, code",
    [
        pytest.param(dict(month_ids=[3, 9], amounts=[1000.0]), "DIFF_PAIRED_ARRAY_LEN", id="array_length"),
        pytest.param(dict(month_ids=[3, 3], amounts=[1.0, 2.0]), "INVALID_VALUE", id="duplicate_month"),
        pytest.param(dict(amounts=[0.0, 1.0]), "INVALID_VALUE", id="zero_amount"),
        pytest.param(dict(interest_rate=101.0), "INVALID_PERC", id="rate_above_100"),
        pytest.param(dict(source_id=INTEREST), "INVALID_REFERENCE", id="reserved_interest_source"),
        pytest.param(dict(loan_name="   "), "INVALID_NAME", id="blank_name"),
    ],
)
def test_post_validation_outcomes_return_422_with_code(api, client_id, overrides, code):
    resp = api.post(f"{BASE}/debt-schedules", json=_post_body(client_id, **overrides))

    assert resp.status_code == 422
    assert resp.json()["detail"]["code"] == code
    assert api.get(f"{BASE}/debt-schedules/{client_id}/{YEAR}").json()["loans"] == []


def test_post_unknown_client_returns_422_invalid_reference(api):
    resp = api.post(f"{BASE}/debt-schedules", json=_post_body(999999))

    assert resp.status_code == 422
    assert resp.json()["detail"]["code"] == "INVALID_REFERENCE"


def test_post_missing_field_is_rejected_by_request_model(api, client_id):
    body = _post_body(client_id)
    del body["loan_name"]

    resp = api.post(f"{BASE}/debt-schedules", json=body)

    assert resp.status_code == 422
    assert isinstance(resp.json()["detail"], list)  # FastAPI's validation error list


@pytest.mark.parametrize(
    "outcome, status_code, code",
    [
        pytest.param(OutcomeKind.DATABASE_BUSY, 503, "SERVICE_BUSY", id="busy"),
        pytest.param(OutcomeKind.DUPLICATED, 409, "DUPLICATED", id="duplicated"),
    ],
)
def test_post_forced_outcomes_map_to_status(api, client_id, monkeypatch, outcome, status_code, code):
    _force_outcome(monkeypatch, "post_debt_schedule", outcome)

    resp = api.post(f"{BASE}/debt-schedules", json=_post_body(client_id))

    assert resp.status_code == status_code
    assert resp.json()["detail"]["code"] == code


def test_post_unexpected_outcome_returns_500(api, client_id, monkeypatch):
    _force_outcome(monkeypatch, "post_debt_schedule", OutcomeKind.UNKNOWN)

    resp = api.post(f"{BASE}/debt-schedules", json=_post_body(client_id))

    assert resp.status_code == 500


# --- PATCH /debt-schedules/{client_id}/{forecast_year}/{loan_id} -------------


def test_patch_returns_200_with_replaced_loan(api, client_id):
    loan_id = _create_loan(api, client_id)

    resp = api.patch(f"{BASE}/debt-schedules/{client_id}/{YEAR}/{loan_id}", json=_patch_body())

    assert resp.status_code == 200
    loan = resp.json()["loans"][0]
    assert loan == {
        "loan_id": loan_id,
        "source_id": LAND,
        "loan_name": "Renamed loan",
        "memo": "updated",
        "principal_outstanding": 50000.0,
        "interest_rate": 4.0,
        "interest_included": True,
        "payments": {"6": 2500.0},
    }
    assert resp.json()["summary"] == {"total_scheduled_payments": 2500.0, "unaccounted_interest": 0}


def test_patch_records_current_user_as_modified_by(api, client_id, db_path):
    loan_id = _create_loan(api, client_id)

    api.patch(f"{BASE}/debt-schedules/{client_id}/{YEAR}/{loan_id}", json=_patch_body())

    assert _modified_by(db_path, loan_id) == API_USER


def test_patch_missing_loan_returns_404(api, client_id):
    resp = api.patch(f"{BASE}/debt-schedules/{client_id}/{YEAR}/999999", json=_patch_body())

    assert resp.status_code == 404
    assert resp.json()["detail"]["code"] == "NOT_FOUND"


def test_patch_loan_in_other_year_returns_404_and_changes_nothing(api, client_id):
    loan_id = _create_loan(api, client_id)
    before = api.get(f"{BASE}/debt-schedules/{client_id}/{YEAR}").json()

    resp = api.patch(f"{BASE}/debt-schedules/{client_id}/{OTHER_YEAR}/{loan_id}", json=_patch_body())

    assert resp.status_code == 404
    assert api.get(f"{BASE}/debt-schedules/{client_id}/{YEAR}").json() == before


@pytest.mark.parametrize(
    "overrides, code",
    [
        pytest.param(dict(month_ids=[6], amounts=[]), "DIFF_PAIRED_ARRAY_LEN", id="array_length"),
        pytest.param(dict(month_ids=[13], amounts=[1.0]), "INVALID_VALUE", id="month_thirteen"),
        pytest.param(dict(interest_included=True, month_ids=[], amounts=[]), "INVALID_VALUE", id="interest_included_without_payments"),
        pytest.param(dict(interest_rate=-1.0), "INVALID_PERC", id="negative_rate"),
        pytest.param(dict(source_id=INTEREST), "INVALID_REFERENCE", id="reserved_interest_source"),
        pytest.param(dict(loan_name=""), "INVALID_NAME", id="empty_name"),
    ],
)
def test_patch_validation_outcomes_return_422_and_change_nothing(api, client_id, overrides, code):
    loan_id = _create_loan(api, client_id)
    before = api.get(f"{BASE}/debt-schedules/{client_id}/{YEAR}").json()

    resp = api.patch(f"{BASE}/debt-schedules/{client_id}/{YEAR}/{loan_id}", json=_patch_body(**overrides))

    assert resp.status_code == 422
    assert resp.json()["detail"]["code"] == code
    assert api.get(f"{BASE}/debt-schedules/{client_id}/{YEAR}").json() == before


def test_patch_busy_returns_503(api, client_id, monkeypatch):
    _force_outcome(monkeypatch, "patch_debt_schedule", OutcomeKind.DATABASE_BUSY)

    resp = api.patch(f"{BASE}/debt-schedules/{client_id}/{YEAR}/1", json=_patch_body())

    assert resp.status_code == 503
    assert resp.json()["detail"]["code"] == "SERVICE_BUSY"


def test_patch_unexpected_outcome_returns_500(api, client_id, monkeypatch):
    _force_outcome(monkeypatch, "patch_debt_schedule", OutcomeKind.UNKNOWN)

    resp = api.patch(f"{BASE}/debt-schedules/{client_id}/{YEAR}/1", json=_patch_body())

    assert resp.status_code == 500


# --- DELETE /debt-schedules/{client_id}/{forecast_year}/{loan_id} ------------


def test_delete_returns_200_with_dataset_without_the_loan(api, client_id):
    keep_id = _create_loan(api, client_id, loan_name="Keep", interest_included=True)
    drop_id = _create_loan(api, client_id, loan_name="Drop")

    resp = api.delete(f"{BASE}/debt-schedules/{client_id}/{YEAR}/{drop_id}")

    assert resp.status_code == 200
    assert [loan["loan_id"] for loan in resp.json()["loans"]] == [keep_id]
    assert resp.json()["summary"]["unaccounted_interest"] == 0


def test_delete_missing_loan_returns_404(api, client_id):
    resp = api.delete(f"{BASE}/debt-schedules/{client_id}/{YEAR}/999999")

    assert resp.status_code == 404
    assert resp.json()["detail"]["code"] == "NOT_FOUND"


def test_delete_loan_in_other_year_returns_404_and_keeps_it(api, client_id):
    loan_id = _create_loan(api, client_id)

    resp = api.delete(f"{BASE}/debt-schedules/{client_id}/{OTHER_YEAR}/{loan_id}")

    assert resp.status_code == 404
    loans = api.get(f"{BASE}/debt-schedules/{client_id}/{YEAR}").json()["loans"]
    assert [loan["loan_id"] for loan in loans] == [loan_id]


def test_delete_busy_returns_503(api, client_id, monkeypatch):
    _force_outcome(monkeypatch, "delete_debt_schedule", OutcomeKind.DATABASE_BUSY)

    resp = api.delete(f"{BASE}/debt-schedules/{client_id}/{YEAR}/1")

    assert resp.status_code == 503
    assert resp.json()["detail"]["code"] == "SERVICE_BUSY"


def test_delete_unexpected_outcome_returns_500(api, client_id, monkeypatch):
    _force_outcome(monkeypatch, "delete_debt_schedule", OutcomeKind.INVALID_REFERENCE)

    resp = api.delete(f"{BASE}/debt-schedules/{client_id}/{YEAR}/1")

    assert resp.status_code == 500