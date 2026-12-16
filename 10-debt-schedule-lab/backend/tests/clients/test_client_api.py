# tests/clients/test_client_api.py

import pytest

from tests.clients.helpers import committed_names
from app.db.sqlite_connection import unit_of_work


#   --- helpers ----------------------------------------
def create(api, name, fiscal_year_end=10):
    """Create a client through the API and return its JSON body."""
    response = api.post("/clients", json={"name": name, "fiscal_year_end": fiscal_year_end})
    assert response.status_code == 201, response.text
    return response.json()

def assert_error(response, status, code):
    """Assert the response matches the error envelop the frontend adapter validates."""
    assert response.status_code == status, response.text
    detail = response.json()["detail"]
    assert detail["code"] == code
    assert isinstance(detail["message"], str)


#   --- GET /clients    ------------------------------------
def test_get_empty_list(api):
    response = api.get("/clients")
    assert response.status_code == 200, response.text
    assert response.json() == []

def test_get_unknown_is_500(api_no_raise):
    response = api_no_raise.get("/clients")
    assert response.status_code == 500, response.text

def test_get_after_create(api):
    client = create(api, "Farm A", 3)
    response = api.get("/clients")
    assert response.status_code == 200, response.text
    assert response.json() == [client]
    assert response.json()[0]["fiscal_year_end"] == 3

#   --- POST /clients   -------------------------------------
def test_post_created(api):
    response = create(api, "Farm A", 3)
    assert set(response.keys()) == {"id", "name", "fiscal_year_end", "modified_by"}
    assert response["name"] == "Farm A"
    assert response["fiscal_year_end"] == 3

def test_post_duplicate(api, db_path):
    create(api, "Farm A")
    response = api.post('/clients', json={"name": "FARM     a", "fiscal_year_end": 10})
    assert_error(response, 409, "DUPLICATE_CLIENT")
    assert committed_names(db_path) == ["Farm A"]

def test_post_duplicate_name_different_month(api, db_path):
    create(api, "Farm A", 10)
    response = api.post('/clients', json={"name": "Farm A", "fiscal_year_end": 3})
    assert_error(response, 409, "DUPLICATE_CLIENT")
    assert committed_names(db_path) == ["Farm A"]

def test_post_whitespace_only(api, db_path):
    response = api.post('/clients', json={"name": "         ", "fiscal_year_end": 10})
    assert_error(response, 422, "INVALID_CLIENT_NAME")
    assert committed_names(db_path) == []

@pytest.mark.parametrize("month", [0, 13])
def test_post_out_of_range_month(api, db_path, month):
    response = api.post('/clients', json={"name": "Farm A", "fiscal_year_end": month})
    assert_error(response, 422, "INVALID_FISCAL_YEAR_END")
    assert committed_names(db_path) == []

@pytest.mark.parametrize("body", [
    {"name": "Farm A"},                              # missing
    {"name": "Farm A", "fiscal_year_end": "abc"},    # not an int
    {"name": "Farm A", "fiscal_year_end": None},     # null
])
def test_post_malformed_month_is_fastapi_default_422(api, db_path, body):
    # Pydantic rejects before the service runs: FastAPI's default shape, not our envelope.
    # The frontend adapter treats this as an unknown outcome.
    response = api.post('/clients', json=body)
    assert response.status_code == 422, response.text
    assert isinstance(response.json()["detail"], list)
    assert committed_names(db_path) == []

def test_post_busy(api, write_blocker, db_path):
    response = api.post('/clients', json={"name": "Farm A", "fiscal_year_end": 10})
    assert_error(response, 503, "SERVICE_BUSY")
    assert committed_names(db_path) == []

def test_post_unknown_is_500(api_no_raise):
    response = api_no_raise.post('/clients', json={"name": "Farm A", "fiscal_year_end": 10})
    assert response.status_code == 500, response.text

#   --- PATCH /clients/{id} --------------------------------------------

def test_patch_updated(api, db_path):
    client_id = create(api, "Farm A", 10)["id"]
    response_patch = api.patch(f'/clients/{client_id}', json={"name": "Farm Z", "fiscal_year_end": 10})
    assert response_patch.status_code == 200, response_patch.text
    response_body = response_patch.json()
    assert response_body["id"] == client_id
    assert response_body["name"] == "Farm Z"
    assert response_body["fiscal_year_end"] == 10
    assert committed_names(db_path) == ["Farm Z"]

def test_patch_month_only(api):
    client_id = create(api, "Farm A", 10)["id"]
    response_patch = api.patch(f'/clients/{client_id}', json={"name": "Farm A", "fiscal_year_end": 3})
    assert response_patch.status_code == 200, response_patch.text
    assert response_patch.json()["fiscal_year_end"] == 3
    assert api.get("/clients").json() == [response_patch.json()]

def test_patch_not_found(api):
    response = api.patch('/clients/999', json={"name": "non-existence", "fiscal_year_end": 10})
    assert_error(response, 404, "CLIENT_NOT_FOUND")

def test_patch_duplicated(api, db_path):
    create(api, "Farm A")
    b_id = create(api, "Farm B")["id"]
    response_patch = api.patch(f'/clients/{b_id}', json={"name": "Farm A", "fiscal_year_end": 10})
    assert_error(response_patch, 409, "DUPLICATE_CLIENT")
    assert committed_names(db_path) == ["Farm A", "Farm B"]

def test_patch_whitspace_only(api, db_path):
    a_id = create(api, "Farm A")["id"]
    response_patch = api.patch(f'/clients/{a_id}', json={"name": "  ", "fiscal_year_end": 10})
    assert_error(response_patch, 422, "INVALID_CLIENT_NAME")

@pytest.mark.parametrize("month", [0, 13])
def test_patch_out_of_range_month(api, month):
    client = create(api, "Farm A", 10)
    response_patch = api.patch(f'/clients/{client["id"]}', json={"name": "Farm Z", "fiscal_year_end": month})
    assert_error(response_patch, 422, "INVALID_FISCAL_YEAR_END")
    assert api.get("/clients").json() == [client]   # unchanged

def test_patch_busy(api, write_blocker2, db_path):
    client_id = create(api, "Farm A")["id"]     # no lock yet
    write_blocker2()                            # now the write lock is held
    response = api.patch(f"/clients/{client_id}", json={"name": "Farm Z", "fiscal_year_end": 10})
    assert_error(response, 503, "SERVICE_BUSY")
    assert committed_names(db_path) == ["Farm A"]

#   --- DELETE /clients/{id}    -------------------------------------------------

def test_delete_deleted(api, db_path):
    a_id = create(api, "Farm A")["id"]
    response = api.delete(f'/clients/{a_id}')
    assert response.status_code == 204, response.text
    assert response.content == b""
    assert committed_names(db_path) == []

def test_delete_not_found(api):
    response = api.delete('/clients/999')
    assert_error(response, 404, "CLIENT_NOT_FOUND")

def test_delete_referenced(api, db_path):
    a_id = create(api, "Farm A")["id"]
    with unit_of_work(db_path) as conn:
        conn.execute(
            """
            INSERT INTO crop_plan (client_id, forecast_year, crop_id, revision_id, category_key, value, modified_by, memo)
            VALUES (?,?,?,?,?,?,?,?)
            RETURNING id, client_id, forecast_year, crop_id, revision_id, category_key, value, modified_by, memo, created_at
            """,
            (a_id, 2026, 1, 1, "unit_price", 80, "Test User", "Test")
        )
    response = api.delete(f'/clients/{a_id}')
    assert_error(response, 409, "CLIENT_REFERENCED")
    assert committed_names(db_path) == ["Farm A"]

def test_delete_busy(api, write_blocker):
    response = api.delete('/clients/1')
    assert_error(response, 503, "SERVICE_BUSY")