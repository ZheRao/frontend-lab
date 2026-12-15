# app/definitions/cash_flow_categories/service.py

import sqlite3

from app.db.sqlite_connection import unit_of_work
from app.db.sqlite_errors import translate_sqlite_error
from app.conventions import BackendKeys, DBErrorKind, OutcomeKind

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

def _get_cash_flow_categories(conn):
    sql = """
        SELECT id, name, name_standardized, modified_by, modified_at
        FROM cash_flow_categories
        ORDER BY id
        """
    cur = conn.execute(sql)
    cols = [c[0] for c in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]

def list_cash_flow_categories(db_path):
    try:
        with unit_of_work(db_path) as conn:
            result = _get_cash_flow_categories(conn)
        return {OUTCOME: OutcomeKind.REFRESHED, RESULT: result}
    except sqlite3.Error as err:
        if translate_sqlite_error(err) == DBErrorKind.BUSY:
            return {OUTCOME: OutcomeKind.DATABASE_BUSY}
        return {OUTCOME: OutcomeKind.UNKNOWN}