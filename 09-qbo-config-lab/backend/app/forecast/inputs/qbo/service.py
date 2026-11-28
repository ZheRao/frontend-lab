# app/forecast/inputs/qbo/service.py

import sqlite3 

from app.db.sqlite_connection import unit_of_work
from app.conventions import DBErrorKind, BackendKeys, OutcomeKind
from app.db.sqlite_errors import translate_sqlite_error

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

def _get_qbo_config(
    conn,
    client_id,
    forecast_year
):
    sql = """
        SELECT id, client_id, forecast_year, source_id, revision_id, perc_change, current_value, memo, modified_by, modified_at
        FROM qbo_configurations
        WHERE client_id = ? AND forecast_year = ?
        ORDER BY id DESC
        """
    cur = conn.execute(sql, (client_id, forecast_year))
    cols = [c[0] for c in cur.description]
    rows = cur.fetchall()
    return [dict(zip(cols, row)) for row in rows]

def _post_qbo_config(
    conn,
    client_id,
    forecast_year,
    source_id,
    revision_id,
    perc_change,
    current_value,
    modified_by,
    memo,
):
    sql = """
        INSERT INTO qbo_configurations (client_id, forecast_year, source_id, revision_id, perc_change, current_value, memo, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING id, client_id, forecast_year, source_id, revision_id, perc_change, current_value, memo, modified_by, modified_at
        """
    cur = conn.execute(sql, (client_id, forecast_year, source_id, revision_id, perc_change, current_value, memo, modified_by))
    cols = [c[0] for c in cur.description]
    row = cur.fetchall()[0]
    return dict(zip(cols, row))

def list_config(
    db_path: str,
    client_id: int,
    forecast_year: int
) -> dict[str, str | list[dict[str, str|int|float]]]:
    try:
        with unit_of_work(db_path) as conn:
            results = _get_qbo_config(conn, client_id, forecast_year)
        return {
            OUTCOME: OutcomeKind.REFRESHED,
            RESULT: results
        }
    except sqlite3.Error as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.BUSY:
            return {
                OUTCOME: OutcomeKind.DATABASE_BUSY
            }
        else:
            return {
                OUTCOME: OutcomeKind.UNKNOWN
            }

def _qbo_insert_validation(perc_change, current_value):
    if ((perc_change is not None and current_value is not None) or 
          (perc_change is None and current_value is None)):
        return 'exclusivity_violation'
    elif perc_change is not None and perc_change < 0:
        return 'negative_perc'
    return 'passed'

def insert_config(
    db_path: str,
    client_id: int,
    forecast_year: int,
    source_id: int,
    revision_id: int,
    perc_change: float|None,
    current_value: float|None,
    modified_by: str,
    memo: str|None = None
) -> dict[str, str | dict[str, str|int|float]]:
    validation_result = _qbo_insert_validation(perc_change, current_value)
    if validation_result == "negative_perc":
        return {
            OUTCOME: OutcomeKind.INVALID_PERC  # invalid percentage outcome for insert_config translates to negative perc_change in router
        }
    elif validation_result == "exclusivity_violation":
        return {
            OUTCOME: OutcomeKind.EXCLUSIVITY_VIOLATION
        }
    try:
        with unit_of_work(db_path) as conn:
            result = _post_qbo_config(
                conn,
                client_id,
                forecast_year,
                source_id, 
                revision_id,
                perc_change,
                current_value,
                modified_by,
                memo
            )
        return {
            OUTCOME: OutcomeKind.CREATED,
            RESULT: result
        }
    except sqlite3.Error as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.NEGATIVE_PERC:
            return {
                OUTCOME: OutcomeKind.INVALID_PERC
            }
        elif kind == DBErrorKind.EXCLUSIVITY:
            return {
                OUTCOME: OutcomeKind.EXCLUSIVITY_VIOLATION
            }
        elif kind == DBErrorKind.FOREIGN_KEY:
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
        