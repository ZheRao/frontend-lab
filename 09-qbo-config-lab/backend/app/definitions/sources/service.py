# app/definitions/sources/service.py

import sqlite3

from app.db.sqlite_connection import unit_of_work
from app.db.sqlite_errors import translate_sqlite_error
from app.conventions import BackendKeys, DBErrorKind, OutcomeKind

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

def _get_sources(conn):
    sql = """
        SELECT id, name, name_standardized, cash_flow_category_id, config_source_id,
               is_positive_signed, modified_by, modified_at
        FROM sources
        ORDER BY id
        """
    cur = conn.execute(sql)
    cols = [c[0] for c in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]

def list_sources(db_path):
    try:
        with unit_of_work(db_path) as conn:
            result = _get_sources(conn)
        return {OUTCOME: OutcomeKind.REFRESHED, RESULT: result}
    except sqlite3.Error as err:
        if translate_sqlite_error(err) == DBErrorKind.BUSY:
            return {OUTCOME: OutcomeKind.DATABASE_BUSY}
        return {OUTCOME: OutcomeKind.UNKNOWN}