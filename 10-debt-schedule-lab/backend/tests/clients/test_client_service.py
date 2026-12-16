# tests/clients/test_client_service.py
#
# Signatures under test:
#   append_client(db_path, name, fiscal_year_end, modified_by)
#   modify_client(db_path, client_id, name, fiscal_year_end, modified_by)

import sqlite3
import pytest

from app.conventions import BackendKeys, OutcomeKind
from app.clients.service import client_list, append_client, modify_client, remove_client
from tests.clients.helpers import committed_names

from app.db.sqlite_connection import unit_of_work

OUTCOME, RESULT = BackendKeys.OUTCOME, BackendKeys.RESULT

#   --- schema backstop (DDL contract) ------------------------
#   The service owns the 1-12 rule; these pin what the DB does on its own.

def test_db_default_fiscal_year_end_is_10(db_path):
    with unit_of_work(db_path) as conn:
        conn.execute(
            "INSERT INTO clients (name, name_standardized, modified_by) VALUES (?, ?, ?)",
            ("Farm A", "farm_a", "Test User")
        )
    listed = client_list(db_path)[RESULT]
    assert listed[0]["fiscal_year_end"] == 10

@pytest.mark.parametrize("month", [0, 13])
def test_db_check_rejects_out_of_range(db_path, month):
    with pytest.raises(sqlite3.IntegrityError) as exc_info:
        with unit_of_work(db_path) as conn:
            conn.execute(
                "INSERT INTO clients (name, name_standardized, fiscal_year_end, modified_by) VALUES (?, ?, ?, ?)",
                ("Farm A", "farm_a", month, "Test User")
            )
    assert exc_info.value.sqlite_errorname == "SQLITE_CONSTRAINT_CHECK"
    assert committed_names(db_path) == []

#   --- client list ----------------------------------

def test_empty_list(db_path):
    result = client_list(db_path)
    assert result[OUTCOME] == OutcomeKind.REFRESHED
    assert result[RESULT] == []

def test_read_after_create(db_path):
    created = append_client(db_path, "FARM A", 3, "Test User")[RESULT]
    listed = client_list(db_path)[RESULT]
    assert created in listed

def test_list_has_only_public_fields(db_path):
    append_client(db_path, "Farm A", 10, "Test User")
    listed = client_list(db_path)[RESULT]
    assert set(listed[0].keys()) == {"id", "name", "fiscal_year_end", "modified_by"}

#   --- append_client: success  -------------------------

def test_create_valid_client(db_path):
    result = append_client(db_path, "Farm A", 3, "Test User")
    assert result[OUTCOME] == OutcomeKind.CREATED
    client = result[RESULT]
    assert isinstance(client["id"], int) and client["id"] > 0
    assert client["name"] == "Farm A"
    assert client["fiscal_year_end"] == 3
    assert client["modified_by"] == "Test User"

def test_create_response_has_only_public_fields(db_path):
    client = append_client(db_path, "Farm A", 10, "Test User")[RESULT]
    assert set(client.keys()) == {"id", "name", "fiscal_year_end", "modified_by"}

@pytest.mark.parametrize("month", [1, 12])
def test_create_boundary_months_accepted(db_path, month):
    result = append_client(db_path, "Farm A", month, "Test User")
    assert result[OUTCOME] == OutcomeKind.CREATED
    assert result[RESULT]["fiscal_year_end"] == month

def test_two_distinct_clients(db_path):
    first = append_client(db_path, "Farm A", 10, "Test User")[RESULT]
    second = append_client(db_path, "Farm B", 10, "Test User")[RESULT]
    assert first["id"] != second["id"]
    assert committed_names(db_path) == ["Farm A", "Farm B"]

def test_name_strip(db_path):
    append_client(db_path, "   Farm  A    ", 10, "Test User")
    assert committed_names(db_path) == ["Farm  A"]

#   --- append_client: rejections   ------------------------

def test_normalized_duplicate_keep_original(db_path):
    append_client(db_path, "Farm A", 10, "Test User")
    result = append_client(db_path, "   FARM    a", 10, "Test User")
    assert result[OUTCOME] == OutcomeKind.DUPLICATED
    assert committed_names(db_path) == ["Farm A"]

def test_same_name_different_month_is_duplicate(db_path):
    # pins UNIQUE (name_standardized): fiscal year end is not part of a client's identity
    append_client(db_path, "Farm A", 10, "Test User")
    result = append_client(db_path, "Farm A", 3, "Test User")
    assert result[OUTCOME] == OutcomeKind.DUPLICATED
    assert RESULT not in result
    assert committed_names(db_path) == ["Farm A"]

@pytest.mark.parametrize("blank", ["", "    ", "\t\n "])
def test_whitespace_only_name_is_rejected_append(db_path, blank):
    result = append_client(db_path, blank, 10, "Test User")
    assert result[OUTCOME] == OutcomeKind.INVALID_NAME
    assert committed_names(db_path) == []

@pytest.mark.parametrize("month", [0, 13, -1])
def test_out_of_range_month_is_rejected_append(db_path, month):
    result = append_client(db_path, "Farm A", month, "Test User")
    assert result[OUTCOME] == OutcomeKind.INVALID_VALUE
    assert RESULT not in result
    assert committed_names(db_path) == []

def test_invalid_name_checked_before_month_append(db_path):
    # pins current check order: name first
    result = append_client(db_path, "   ", 13, "Test User")
    assert result[OUTCOME] == OutcomeKind.INVALID_NAME

#   --- append_client: failures --------------------------------
def test_database_error_is_unknown_append(db_without_schema):
    result = append_client(db_without_schema, "Farm A", 10, "Test User")
    assert result[OUTCOME] == OutcomeKind.UNKNOWN
    assert RESULT not in result

def test_busy_database_append(db_path, monkeypatch):
    monkeypatch.setattr("app.config.BUSY_TIMEOUT", 0.1)

    blocker = sqlite3.connect(db_path, autocommit=False)
    try:
        blocker.execute(
            "INSERT INTO clients (name, name_standardized, modified_by) VALUES (?, ?, ?)",
            ("Blocker", "blocker", "Test")
        )   # holds write block, uncommitted
        result = append_client(db_path, "FARM A", 10, "Test User")
        assert result[OUTCOME] == OutcomeKind.DATABASE_BUSY
        assert RESULT not in result
    finally:
        blocker.rollback()
        blocker.close()

    assert committed_names(db_path) == []

#   --- modify_client: success  ---------------------------------------
def test_rename_existing_client(db_path):
    old_client = append_client(db_path, "Farm A", 10, "Test User 1")[RESULT]
    result_update = modify_client(db_path, old_client["id"], "Farm Z", 10, "Test User 2")
    assert result_update[OUTCOME] == OutcomeKind.UPDATED
    client = result_update[RESULT]
    assert client["id"] == old_client["id"]
    assert client["name"] == "Farm Z"
    assert client["fiscal_year_end"] == 10
    assert client["modified_by"] == "Test User 2"
    assert committed_names(db_path) == ["Farm Z"]

def test_change_month_only(db_path):
    old_client = append_client(db_path, "Farm A", 10, "Test User 1")[RESULT]
    result_update = modify_client(db_path, old_client["id"], "Farm A", 3, "Test User 2")
    assert result_update[OUTCOME] == OutcomeKind.UPDATED
    client = result_update[RESULT]
    assert client["name"] == "Farm A"
    assert client["fiscal_year_end"] == 3
    assert client["modified_by"] == "Test User 2"
    assert client_list(db_path)[RESULT] == [client]

def test_rename_changes_standardized_key(db_path):
    client_id = append_client(db_path, "Farm A", 10, "Test User")[RESULT]["id"]
    with unit_of_work(db_path) as conn:
        old_key = conn.execute("SELECT name_standardized FROM clients WHERE id = ?", (client_id,)).fetchone()[0]
    modify_client(db_path, client_id, "Farm Z", 10, "Test User")
    with unit_of_work(db_path) as conn:
        new_key = conn.execute("SELECT name_standardized FROM clients WHERE id = ?", (client_id,)).fetchone()[0]
    assert old_key == "farm_a"
    assert new_key == "farm_z"

def test_rename_to_own_name_in_different_case(db_path):
    result = append_client(db_path, "Farm A", 10, "Test User 1")
    result_updated = modify_client(db_path, result[RESULT]["id"], "FARM   A", 10, "Test User 2")
    assert committed_names(db_path) == ["FARM   A"]
    assert result_updated[OUTCOME] == OutcomeKind.UPDATED

#   --- modify_client: failures  ---------------------------------------

def test_nonexistent_id_is_not_found(db_path):
    append_client(db_path, "Farm A", 10, "Test User")
    result = modify_client(db_path, 999, "Farm Not Exist", 10, "Test User")
    assert result[OUTCOME] == OutcomeKind.NOT_FOUND
    assert RESULT not in result
    assert committed_names(db_path) == ["Farm A"]

def test_rename_to_other_clients_name_is_duplicate(db_path):
    append_client(db_path, "Farm A", 10, "Test User")
    old_result = append_client(db_path, "Farm B", 10, "Test User")
    result = modify_client(db_path, old_result[RESULT]["id"], "FARM   A", 10, "Test User")
    assert RESULT not in result
    assert result[OUTCOME] == OutcomeKind.DUPLICATED
    assert committed_names(db_path) == ["Farm A", "Farm B"]

def test_rename_to_other_clients_name_with_different_month_is_duplicate(db_path):
    append_client(db_path, "Farm A", 10, "Test User")
    old_result = append_client(db_path, "Farm B", 10, "Test User")
    result = modify_client(db_path, old_result[RESULT]["id"], "Farm A", 3, "Test User")
    assert result[OUTCOME] == OutcomeKind.DUPLICATED
    assert committed_names(db_path) == ["Farm A", "Farm B"]

def test_busy_database_modify(db_path, monkeypatch):
    monkeypatch.setattr("app.config.BUSY_TIMEOUT", 0.1)
    old_result = append_client(db_path, "Farm A", 10, "Test User")
    blocker = sqlite3.connect(db_path, autocommit=False)
    try:
        blocker.execute("INSERT INTO clients (name, name_standardized, modified_by) VALUES (?, ?, ?)", ("test", "test", "test"))
        result = modify_client(db_path, old_result[RESULT]["id"], "test2", 10, "test2")
        assert result[OUTCOME] == OutcomeKind.DATABASE_BUSY
        assert RESULT not in result
    finally:
        blocker.rollback()
        blocker.close()
    assert committed_names(db_path) == ["Farm A"]

def test_database_error_is_unknown_modify(db_without_schema):
    result = modify_client(db_without_schema, 999, "Farm A", 10, "Test User")
    assert result[OUTCOME] == OutcomeKind.UNKNOWN
    assert RESULT not in result

#   --- modify_client: rejection    ----------------------------------
@pytest.mark.parametrize("blank", ["", "    ", "\t\n "])
def test_whitespace_only_name_is_rejected_modify(db_path, blank):
    old_result = append_client(db_path, "Farm A", 10, "Test User")
    result = modify_client(db_path, old_result[RESULT]["id"], blank, 10, "Test User")
    assert RESULT not in result
    assert result[OUTCOME] == OutcomeKind.INVALID_NAME
    assert committed_names(db_path) == ["Farm A"]

@pytest.mark.parametrize("month", [0, 13, -1])
def test_out_of_range_month_is_rejected_modify(db_path, month):
    old_client = append_client(db_path, "Farm A", 10, "Test User")[RESULT]
    result = modify_client(db_path, old_client["id"], "Farm Z", month, "Test User 2")
    assert result[OUTCOME] == OutcomeKind.INVALID_VALUE
    assert RESULT not in result
    assert client_list(db_path)[RESULT] == [old_client]   # name, month, modified_by all unchanged

def test_invalid_name_checked_before_month_modify(db_path):
    old_client = append_client(db_path, "Farm A", 10, "Test User")[RESULT]
    result = modify_client(db_path, old_client["id"], "   ", 13, "Test User")
    assert result[OUTCOME] == OutcomeKind.INVALID_NAME


#   --- delete_client: success  -----------------------------------------
def test_delete_existing_client(db_path):
    client = append_client(db_path, "Farm A", 10, "Test User")[RESULT]
    append_client(db_path, "Farm B", 10, "Test User")
    result_delete = remove_client(db_path, client["id"])
    assert result_delete[OUTCOME] == OutcomeKind.DELETED
    assert result_delete[RESULT]["id"] == client["id"]
    assert committed_names(db_path) == ["Farm B"]

def test_deleted_id_not_reused_and_have_increment_id(db_path):
    append_client(db_path, "Farm A", 10, "Test User")
    result = append_client(db_path, "Farm B", 10, "Test User")
    result_delete = remove_client(db_path, result[RESULT]["id"])
    result_append_after_delete = append_client(db_path, "Farm B", 10, "Test User")
    assert result_append_after_delete[RESULT]["id"] > result_delete[RESULT]["id"]
    assert committed_names(db_path) == ["Farm A", "Farm B"]

#   --- delete_client: failures -------------------------------------------
def test_delete_non_existing_client(db_path):
    append_client(db_path, "Farm A", 10, "Test User")
    result_delete = remove_client(db_path, 999)
    assert result_delete[OUTCOME] == OutcomeKind.NOT_FOUND
    assert RESULT not in result_delete
    assert committed_names(db_path) == ["Farm A"]


def test_busy_database_delete(db_path, monkeypatch):
    monkeypatch.setattr("app.config.BUSY_TIMEOUT", 0.1)
    old_result = append_client(db_path, "Farm A", 10, "Test User")
    blocker = sqlite3.connect(db_path, autocommit=False)
    try:
        blocker.execute("INSERT INTO clients (name, name_standardized, modified_by) VALUES (?, ?, ?)", ("test", "test", "test"))
        result = remove_client(db_path, old_result[RESULT]["id"])
        assert result[OUTCOME] == OutcomeKind.DATABASE_BUSY
        assert RESULT not in result
    finally:
        blocker.rollback()
        blocker.close()
    assert committed_names(db_path) == ["Farm A"]

def test_database_error_is_unknown_delete(db_without_schema):
    result = remove_client(db_without_schema, 999)
    assert result[OUTCOME] == OutcomeKind.UNKNOWN
    assert RESULT not in result

def test_delete_referenced_client(db_path):
    client = append_client(db_path, "Farm A", 10, "Test User")[RESULT]
    append_client(db_path, "Farm B", 10, "Test User")
    with unit_of_work(db_path) as conn:
        conn.execute(
            """
            INSERT INTO crop_plan (client_id, forecast_year, crop_id, revision_id, category_key, value, modified_by, memo)
            VALUES (?,?,?,?,?,?,?,?)
            RETURNING id, client_id, forecast_year, crop_id, revision_id, category_key, value, modified_by, memo, created_at
            """,
            (client["id"], 2026, 1, 1, "unit_price", 80, "Test User", "Test")
        )
    result_delete = remove_client(db_path, client["id"])
    assert RESULT not in result_delete
    assert result_delete[OUTCOME] == OutcomeKind.REFERENCED
    assert committed_names(db_path) == ["Farm A", "Farm B"]