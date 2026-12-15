# tests/forecast/inputs/monthly_allocation/test_monthly_allocation_api.py

#
# Assumptions (adjust if they don't hold):
#   - crops 1, 2, 3 exist in the seeded crop catalog (crop_id has a FK to it, or no FK at all)
#   - sources 1 and 2 exist; no source-type check is enforced (D5), so any source id works
#   - the router imports the four with-crop services into its own namespace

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
CROP_ROW_KEYS = {"client_id", "forecast_year", "crop_id", "source_id", "month_id", "perc", "modified_by", "modified_at"}
COVERAGE_KEYS = {"client_id", "forecast_year", "crop_id", "source_id"}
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


#   --- fixtures --------------------------------------------------------------------------------------------------


def single_body(**overrides):
    body = dict(client_id=1, forecast_year=2026, crop_id=1, source_id=1, month_ids=ALL_MONTHS, percs=EVEN)
    body.update(overrides)
    return body

def batch_body(**overrides):
    body = dict(client_id=1, forecast_year=2026, crop_ids=[1, 2], source_id=1, month_ids=ALL_MONTHS, percs=EVEN)
    body.update(overrides)
    return body

def put_single(api, **overrides):
    return api.put(f"{BASE}/crop", json=single_body(**overrides))

def put_batch(api, **overrides):
    return api.put(f"{BASE}/crop/all", json=batch_body(**overrides))

def get_crop(api, client_id=1, forecast_year=2026, crop_id=1):
    res = api.get(f"{BASE}/crop/{client_id}/{forecast_year}/{crop_id}")
    assert res.status_code == 200
    return res.json()

def get_coverage(api, client_id=1, forecast_year=2026):
    res = api.get(f"{BASE}/crop-coverage/{client_id}/{forecast_year}")
    assert res.status_code == 200
    return res.json()

def schedule(rows, source_id):
    """month -> perc for one source, order-independent (the GET has no ORDER BY)."""
    return {r["month_id"]: r["perc"] for r in rows if r["source_id"] == source_id}

def pairs(coverage):
    return {(r["crop_id"], r["source_id"]) for r in coverage}

#   --- GET coverage ----------------------------------------------------------------------------------------------

def test_coverage_with_no_schedules_returns_200_empty(api):
    assert get_coverage(api) == []

def test_coverage_returns_distinct_crop_source_pairs(api):
    put_single(api, crop_id=1, source_id=1)                          # 12 rows, one pair
    put_single(api, crop_id=1, source_id=2, month_ids=[1], percs=[100])
    put_single(api, crop_id=2, source_id=1, month_ids=[5], percs=[40])
    coverage = get_coverage(api)
    assert len(coverage) == 3
    assert pairs(coverage) == {(1, 1), (1, 2), (2, 1)}
    assert all(set(r) == COVERAGE_KEYS for r in coverage)

def test_coverage_excludes_no_crop_rows(api):
    api.post(BASE, json=dict(client_id=1, forecast_year=2026, source_id=1, month_ids=ALL_MONTHS, percs=EVEN))
    assert get_coverage(api) == []

def test_coverage_is_scoped_to_client_and_year(api):
    put_single(api, client_id=2)
    assert get_coverage(api) == []
    assert pairs(get_coverage(api, client_id=2)) == {(1, 1)}

def test_coverage_non_integer_path_returns_422(api):
    assert api.get(f"{BASE}/crop-coverage/abc/2026").status_code == 422

#   --- GET crop schedule -----------------------------------------------------------------------------------------

def test_crop_get_with_no_schedule_returns_200_empty(api):
    assert get_crop(api) == []

def test_crop_get_returns_all_sources_for_one_crop(api):
    put_single(api, crop_id=1, source_id=1)
    put_single(api, crop_id=1, source_id=2, month_ids=[9, 10], percs=[10, 30])
    put_single(api, crop_id=2, source_id=1, month_ids=[1], percs=[100])
    rows = get_crop(api, crop_id=1)
    assert len(rows) == 14
    assert {r["crop_id"] for r in rows} == {1}
    assert schedule(rows, 2) == {9: 10, 10: 30}
    assert all(set(r) == CROP_ROW_KEYS for r in rows)

def test_crop_get_excludes_no_crop_rows(api):
    api.post(BASE, json=dict(client_id=1, forecast_year=2026, source_id=1, month_ids=ALL_MONTHS, percs=EVEN))
    assert get_crop(api) == []

def test_crop_get_non_integer_path_returns_422(api):
    assert api.get(f"{BASE}/crop/1/2026/abc").status_code == 422

#   --- PUT single crop -------------------------------------------------------------------------------------------

def test_put_single_creates_schedule_and_returns_200(api):
    res = put_single(api, month_ids=[9, 10, 11], percs=[10, 20, 10])
    assert res.status_code == 200
    rows = get_crop(api)
    assert schedule(rows, 1) == {9: 10, 10: 20, 11: 10}
    assert all(r["modified_by"] == TEST_USER for r in rows)

def test_put_single_replaces_only_target_crop_and_source(api):
    put_single(api, crop_id=1, source_id=1)
    put_single(api, crop_id=1, source_id=2, month_ids=[1], percs=[100])
    put_single(api, crop_id=2, source_id=1, month_ids=[6], percs=[50])
    other_source_before = schedule(get_crop(api, crop_id=1), 2)
    other_crop_before = get_crop(api, crop_id=2)

    assert put_single(api, crop_id=1, source_id=1, month_ids=[4, 10], percs=[30, 70]).status_code == 200

    crop_1 = get_crop(api, crop_id=1)
    assert schedule(crop_1, 1) == {4: 30, 10: 70}
    assert schedule(crop_1, 2) == other_source_before
    assert get_crop(api, crop_id=2) == other_crop_before

def test_put_single_keeps_full_precision(api):
    put_single(api, month_ids=[1, 2, 3], percs=[100 / 3] * 3)
    assert all(r["perc"] == pytest.approx(100 / 3, abs=1e-12) for r in get_crop(api))

@pytest.mark.parametrize("override, code", [
    ({"month_ids": [1, 2], "percs": [100]},   "DIFF_PAIRED_ARRAY_LEN"),
    ({"month_ids": [], "percs": []},          "INVALID_VALUE"),
    ({"month_ids": [0], "percs": [100]},      "INVALID_VALUE"),
    ({"month_ids": [13], "percs": [100]},     "INVALID_VALUE"),
    ({"month_ids": [2, 2], "percs": [50, 50]}, "INVALID_VALUE"),
    ({"month_ids": [1], "percs": [0]},        "INVALID_PERC"),
    ({"month_ids": [1], "percs": [-1]},       "INVALID_PERC"),
    ({"month_ids": [1], "percs": [101]},      "INVALID_PERC"),
])
def test_put_single_invalid_returns_422_and_keeps_existing(api, override, code):
    put_single(api)
    before = get_crop(api)
    res = put_single(api, **override)
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == code
    assert get_crop(api) == before

@pytest.mark.parametrize("override", [{"client_id": 999}, {"source_id": 999}])
def test_put_single_unknown_reference_returns_422(api, override):
    res = put_single(api, **override)
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == "INVALID_REFERENCE"

def test_put_single_missing_field_returns_422(api):
    body = single_body()
    del body["crop_id"]
    assert api.put(f"{BASE}/crop", json=body).status_code == 422

#   --- PUT all crops ---------------------------------------------------------------------------------------------

def test_put_batch_writes_every_given_crop(api):
    res = put_batch(api, crop_ids=[1, 2], month_ids=[9, 10, 11], percs=[10, 20, 10])
    assert res.status_code == 200
    for crop_id in (1, 2):
        rows = get_crop(api, crop_id=crop_id)
        assert schedule(rows, 1) == {9: 10, 10: 20, 11: 10}
        assert all(r["modified_by"] == TEST_USER for r in rows)

def test_put_batch_writes_exactly_given_crops(api):
    put_single(api, crop_id=3, month_ids=[6], percs=[50])
    before = get_crop(api, crop_id=3)
    put_batch(api, crop_ids=[1, 2])
    assert get_crop(api, crop_id=3) == before

def test_put_batch_overwrites_crop_specific_schedules(api):
    put_single(api, crop_id=1, month_ids=[1], percs=[100])
    put_single(api, crop_id=2, month_ids=[2, 3], percs=[40, 60])
    put_batch(api, crop_ids=[1, 2], month_ids=[9, 10], percs=[50, 50])
    assert schedule(get_crop(api, crop_id=1), 1) == {9: 50, 10: 50}
    assert schedule(get_crop(api, crop_id=2), 1) == {9: 50, 10: 50}

def test_put_batch_leaves_other_sources_untouched(api):
    put_single(api, crop_id=1, source_id=2, month_ids=[1], percs=[100])
    put_batch(api, crop_ids=[1, 2], source_id=1)
    assert schedule(get_crop(api, crop_id=1), 2) == {1: 100}
    assert schedule(get_crop(api, crop_id=2), 2) == {}

def test_put_batch_empty_crop_ids_is_a_no_op(api):
    put_single(api)
    before = get_crop(api)
    assert put_batch(api, crop_ids=[]).status_code == 200
    assert get_crop(api) == before

@pytest.mark.parametrize("override, code", [
    ({"month_ids": [1, 2], "percs": [100]},   "DIFF_PAIRED_ARRAY_LEN"),
    ({"month_ids": [], "percs": []},          "INVALID_VALUE"),
    ({"month_ids": [13], "percs": [100]},     "INVALID_VALUE"),
    ({"month_ids": [2, 2], "percs": [50, 50]}, "INVALID_VALUE"),
    ({"month_ids": [1], "percs": [0]},        "INVALID_PERC"),
    ({"month_ids": [1], "percs": [101]},      "INVALID_PERC"),
])
def test_put_batch_invalid_returns_422_and_keeps_existing(api, override, code):
    put_batch(api)
    before = {c: get_crop(api, crop_id=c) for c in (1, 2)}
    res = put_batch(api, **override)
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == code
    assert {c: get_crop(api, crop_id=c) for c in (1, 2)} == before

@pytest.mark.parametrize("override", [{"client_id": 999}, {"source_id": 999}])
def test_put_batch_unknown_reference_returns_422(api, override):
    res = put_batch(api, **override)
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == "INVALID_REFERENCE"

def test_put_batch_missing_field_returns_422(api):
    body = batch_body()
    del body["crop_ids"]
    assert api.put(f"{BASE}/crop/all", json=body).status_code == 422


#   --- outcome mapping -------------------------------------------------------------------------------------------

READS = [
    ("list_allocation_coverage", lambda api: api.get(f"{BASE}/crop-coverage/1/2026")),
    ("list_allocation_crop",     lambda api: api.get(f"{BASE}/crop/1/2026/1")),
]
WRITES = [
    ("put_monthly_allocation_crop",  lambda api: put_single(api)),
    ("put_monthly_allocation_crops", lambda api: put_batch(api)),
]

@pytest.mark.parametrize("name, call", READS + WRITES)
def test_busy_returns_503(api, monkeypatch, name, call):
    patch_outcome(monkeypatch, name, OutcomeKind.DATABASE_BUSY)
    res = call(api)
    assert res.status_code == 503
    assert res.json()["detail"]["code"] == "SERVICE_BUSY"

@pytest.mark.parametrize("name, call", WRITES)
def test_write_duplicated_outcome_returns_409(api, monkeypatch, name, call):
    patch_outcome(monkeypatch, name, OutcomeKind.DUPLICATED)
    res = call(api)
    assert res.status_code == 409
    assert res.json()["detail"]["code"] == "DUPLICATED_ALLOCATION"

@pytest.mark.parametrize("name, call", READS + WRITES)
def test_unknown_outcome_raises(api, monkeypatch, name, call):
    patch_outcome(monkeypatch, name, OutcomeKind.UNKNOWN)
    with pytest.raises(RuntimeError):
        call(api)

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

def test_put_duplicate_months_returns_422_and_keeps_existing(api):
    api.post(BASE, json=create_body())
    before = get_schedule(api)
    res = api.put(path(), json={"month_ids": [2, 2], "percs": [50, 50]})
    assert res.status_code == 422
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
def test_unknown_outcome_raises2(api, monkeypatch, name, call):
    patch_outcome(monkeypatch, name, OutcomeKind.UNKNOWN)
    with pytest.raises(RuntimeError):
        call(api)