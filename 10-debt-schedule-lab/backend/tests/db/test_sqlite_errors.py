# tests/db/test_sqlite_errors.py

import sqlite3 
import pytest 
from app.conventions import DBErrorKind
from app.db.sqlite_connection import unit_of_work
from app.db.sqlite_errors import translate_sqlite_error
from tests.clients.helpers import insert_client, committed_names 

#   --- clients ----------------------------------------------------------------------------------------------------

def test_duplicate_is_unique_and_rolls_back_whole_unit(db_path):
    with pytest.raises(sqlite3.IntegrityError) as exc_info:
        with unit_of_work(db_path) as conn:
            insert_client(conn, "Farm A")
            insert_client(conn, "FARM     a")
    assert translate_sqlite_error(exc_info.value) == DBErrorKind.UNIQUE 
    assert committed_names(db_path) == []

def test_non_sqlite_error_is_unrecognized():
    assert translate_sqlite_error(ValueError("x")) == DBErrorKind.UNRECOGNIZED

def test_lock_contention_is_busy(db_path):
    with pytest.raises(sqlite3.OperationalError) as exc_info:
        with unit_of_work(db_path, timeout=0.1) as first:
            insert_client(first, "Farm A")
            with unit_of_work(db_path, timeout=0.1) as second:
                insert_client(second, "Farm B")
    assert translate_sqlite_error(exc_info.value) == DBErrorKind.BUSY
    assert committed_names(db_path) == []

def test_not_null(db_path):
    with pytest.raises(sqlite3.IntegrityError) as exc_info:
        with unit_of_work(db_path) as conn:
            conn.execute("INSERT INTO clients (name, modified_by) VALUES (?, ?)", ("Farm D", "Test User"))
    assert translate_sqlite_error(exc_info.value) == DBErrorKind.NOT_NULL
    assert committed_names(db_path) == []

def test_fk_delete_reference(db_path):
    with pytest.raises(sqlite3.IntegrityError) as exc_info:
        with unit_of_work(db_path) as conn:
            insert_client(conn, "Farm A")
            conn.execute(
                        """
                        INSERT INTO crop_plan (client_id, forecast_year, crop_id, revision_id, category_key, value, modified_by, memo)
                        VALUES (?,?,?,?,?,?,?,?)
                        RETURNING id, client_id, forecast_year, crop_id, revision_id, category_key, value, modified_by, memo, created_at
                        """,
                        (1, 2026, 1, 1, "unit_price", 80, "Test User", "Test")
                    )
            conn.execute("DELETE FROM clients WHERE id=1")
    assert translate_sqlite_error(exc_info.value) == DBErrorKind.FOREIGN_KEY
    assert committed_names(db_path) == []

def test_fk_insert_orphan(db_path):
    with pytest.raises(sqlite3.IntegrityError) as exc_info:
        with unit_of_work(db_path) as conn:
            insert_client(conn, "Farm A")
            conn.execute(
                        """
                        INSERT INTO crop_plan (client_id, forecast_year, crop_id, revision_id, category_key, value, modified_by, memo)
                        VALUES (?,?,?,?,?,?,?,?)
                        RETURNING id, client_id, forecast_year, crop_id, revision_id, category_key, value, modified_by, memo, created_at
                        """,
                        (999, 2026, 1, 1, "unit_price", 80, "Test User", "Test")
                    )
    assert translate_sqlite_error(exc_info.value) == DBErrorKind.FOREIGN_KEY
    assert committed_names(db_path) == []

#   --- qbo configurations: CHECK constraints against the real schema -------------------------------------------
#
#   These run against the real schema on purpose: they fail if a constraint is renamed in schema.sql
#   without updating the exact-name match in translate_sqlite_error.

def insert_qbo_config(conn, perc_change, current_value):
    """Insert one configuration row with valid references, so only the CHECK under test can fail."""
    conn.execute(
        """
        INSERT INTO qbo_configurations
            (client_id, forecast_year, source_id, revision_id, perc_change, current_value, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (1, 2026, 1, 1, perc_change, current_value, "Test User"),
    )

def committed_qbo_config_count(db_path):
    conn = sqlite3.connect(db_path)
    try:
        return conn.execute("SELECT COUNT(*) FROM qbo_configurations").fetchone()[0]
    finally:
        conn.close()

def test_both_modes_present_is_exclusivity(db_path):
    with pytest.raises(sqlite3.IntegrityError) as exc_info:
        with unit_of_work(db_path) as conn:
            insert_client(conn, "Farm A")
            insert_qbo_config(conn, perc_change=2.5, current_value=18000)
    assert translate_sqlite_error(exc_info.value) == DBErrorKind.EXCLUSIVITY
    assert committed_names(db_path) == []
    assert committed_qbo_config_count(db_path) == 0

def test_neither_mode_present_is_exclusivity(db_path):
    with pytest.raises(sqlite3.IntegrityError) as exc_info:
        with unit_of_work(db_path) as conn:
            insert_client(conn, "Farm A")
            insert_qbo_config(conn, perc_change=None, current_value=None)
    assert translate_sqlite_error(exc_info.value) == DBErrorKind.EXCLUSIVITY
    assert committed_names(db_path) == []
    assert committed_qbo_config_count(db_path) == 0

def test_negative_perc_change_is_negative_perc(db_path):
    with pytest.raises(sqlite3.IntegrityError) as exc_info:
        with unit_of_work(db_path) as conn:
            insert_client(conn, "Farm A")
            insert_qbo_config(conn, perc_change=-1, current_value=None)
    assert translate_sqlite_error(exc_info.value) == DBErrorKind.NEGATIVE_PERC
    assert committed_names(db_path) == []
    assert committed_qbo_config_count(db_path) == 0

def test_valid_modes_are_accepted(db_path):
    # Control case: proves the helper's references are valid, so the failures above come from the CHECKs alone.
    with unit_of_work(db_path) as conn:
        insert_client(conn, "Farm A")
        insert_qbo_config(conn, perc_change=2.5, current_value=None)
        insert_qbo_config(conn, perc_change=0, current_value=None)
        insert_qbo_config(conn, perc_change=None, current_value=-50)  # negative fixed values are allowed
    assert committed_qbo_config_count(db_path) == 3

#   --- classification branches, independent of the schema ------------------------------------------------------

def _raise_from(sql_setup, sql_trigger, args=()):
    """Run statements on a throwaway in-memory database and return the sqlite3 error raised by the last one."""
    conn = sqlite3.connect(":memory:")
    try:
        conn.executescript(sql_setup)
        with pytest.raises(sqlite3.Error) as exc_info:
            conn.execute(sql_trigger, args)
        return exc_info.value
    finally:
        conn.close()

def test_unknown_check_constraint_is_unrecognized():
    err = _raise_from(
        "CREATE TABLE t (x REAL, CONSTRAINT some_other_rule CHECK (x > 0));",
        "INSERT INTO t VALUES (?)", (-1,),
    )
    assert err.sqlite_errorname == "SQLITE_CONSTRAINT_CHECK"
    assert translate_sqlite_error(err) == DBErrorKind.UNRECOGNIZED

def test_check_name_is_matched_exactly_not_by_substring():
    # A constraint whose name merely contains a known name must not be classified as that kind.
    err = _raise_from(
        "CREATE TABLE t (x REAL, CONSTRAINT perc_change_non_negative_v2 CHECK (x >= 0));",
        "INSERT INTO t VALUES (?)", (-1,),
    )
    assert translate_sqlite_error(err) == DBErrorKind.UNRECOGNIZED

def test_trigger_with_foreign_key_message_is_foreign_key():
    err = _raise_from(
        """
        CREATE TABLE t (x INTEGER);
        CREATE TRIGGER guard BEFORE INSERT ON t
        BEGIN SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed'); END;
        """,
        "INSERT INTO t VALUES (1)",
    )
    assert err.sqlite_errorname == "SQLITE_CONSTRAINT_TRIGGER"
    assert translate_sqlite_error(err) == DBErrorKind.FOREIGN_KEY

def test_trigger_with_other_message_is_unrecognized():
    err = _raise_from(
        """
        CREATE TABLE t (x INTEGER);
        CREATE TRIGGER guard BEFORE INSERT ON t
        BEGIN SELECT RAISE(ABORT, 'custom rule broken'); END;
        """,
        "INSERT INTO t VALUES (1)",
    )
    assert err.sqlite_errorname == "SQLITE_CONSTRAINT_TRIGGER"
    assert translate_sqlite_error(err) == DBErrorKind.UNRECOGNIZED

def test_sqlite_error_without_errorname_is_unrecognized():
    # Hand-built errors (or ones from older Python versions) carry no sqlite_errorname attribute.
    err = sqlite3.Error("hand made")
    assert getattr(err, "sqlite_errorname", None) is None
    assert translate_sqlite_error(err) == DBErrorKind.UNRECOGNIZED
