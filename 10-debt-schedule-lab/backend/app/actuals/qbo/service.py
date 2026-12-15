# app/actuals/qbo/service.py

import sqlite3

from app.db.sqlite_connection import unit_of_work
from app.db.sqlite_errors import translate_sqlite_error

from app.conventions import BackendKeys, DBErrorKind, OutcomeKind

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

def _get_qbo_actual(conn, client_id, fiscal_year):
    sql = """
        SELECT id, client_id, fiscal_year, source_id, value, memo, modified_by, modified_at
        FROM qbo_actuals
        WHERE client_id = ? AND fiscal_year = ?
        ORDER BY id DESC
        """
    cur = conn.execute(sql, (client_id, fiscal_year))
    cols = [c[0] for c in cur.description]
    rows = cur.fetchall()
    return [dict(zip(cols, row)) for row in rows]

def _post_qbo_actual(
    conn,
    client_id,
    fiscal_year,
    source_id,
    value,
    modified_by,
    memo
):
    sql="""
        INSERT INTO qbo_actuals (client_id, fiscal_year, source_id, value, memo, modified_by)
        VALUES (?, ?, ?, ?, ?, ?)
        RETURNING id, client_id, fiscal_year, source_id, value, memo, modified_by, modified_at
        """
    cur = conn.execute(sql, (client_id, fiscal_year, source_id, value, memo, modified_by))
    cols = [c[0] for c in cur.description]
    row = cur.fetchall()[0]
    return dict(zip(cols, row))

def list_qbo_actuals(db_path: str, client_id: int, fiscal_year: int):
    try:
        with unit_of_work(db_path) as conn:
            result = _get_qbo_actual(conn, client_id, fiscal_year)
        return {
            OUTCOME: OutcomeKind.REFRESHED,
            RESULT: result
        }
    except sqlite3.Error as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.BUSY:
            return {
                OUTCOME: OutcomeKind.DATABASE_BUSY
            }
        elif kind == DBErrorKind.FOREIGN_KEY:
            return {
                OUTCOME: OutcomeKind.INVALID_REFERENCE
            }
        return {
            OUTCOME: OutcomeKind.UNKNOWN
        }

def insert_qbo_actual(
    db_path: str,
    client_id: int,
    fiscal_year: int,
    source_id: int,
    value: float,
    modified_by: str,
    memo: str | None = None
):
    try:
        with unit_of_work(db_path) as conn:
            result = _post_qbo_actual(
                conn,
                client_id,
                fiscal_year,
                source_id,
                value,
                modified_by,
                memo
            )
        return {
            OUTCOME: OutcomeKind.CREATED,
            RESULT: result
        }
    except sqlite3.Error as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.FOREIGN_KEY:
            return {
                OUTCOME: OutcomeKind.INVALID_REFERENCE
            }
        elif kind == DBErrorKind.BUSY:
            return {
                OUTCOME: OutcomeKind.DATABASE_BUSY
            }
        return {
            OUTCOME: OutcomeKind.UNKNOWN
        }