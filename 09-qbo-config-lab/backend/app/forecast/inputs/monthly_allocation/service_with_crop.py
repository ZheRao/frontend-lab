# app/forecast/inputs/monthly_allocation/service_with_crop.py

import sqlite3 

from app.db.sqlite_connection import unit_of_work
from app.db.sqlite_errors import translate_sqlite_error

from app.conventions import DBErrorKind, BackendKeys, OutcomeKind

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT


def _validate_perc(perc):
    """perc must be between 0 and 100"""
    if perc <= 0 or perc > 100:
        return False
    return True 

def _validate_months(month_ids):
    """at least one month; easch between 1 and 12; no duplicates"""
    if not month_ids: return False 
    if len(set(month_ids)) != len(month_ids): return False 
    return all(1 <= m <= 12 for m in month_ids)


def _get_crop_coverage(conn:sqlite3.Connection, client_id, forecast_year):
    sql = """
        SELECT DISTINCT client_id, forecast_year, source_id, crop_id
        FROM monthly_allocation
        WHERE client_id = ? AND forecast_year = ? AND crop_id IS NOT NULL
        """
    cur = conn.execute(sql, (client_id, forecast_year))
    cols = [c[0] for c in cur.description]
    rows = cur.fetchall()
    return [dict(zip(cols, row)) for row in rows]

def list_allocation_coverage(db_path, client_id, forecast_year):
    try:
        with unit_of_work(db_path) as conn:
            result = _get_crop_coverage(conn, client_id, forecast_year)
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
        return {
            OUTCOME: OutcomeKind.UNKNOWN
        }

def _get_monthly_allocation_crop(conn: sqlite3.Connection, client_id, forecast_year, crop_id):
    sql = """
        SELECT client_id, forecast_year, source_id, crop_id, month_id, perc, modified_by, modified_at
        FROM monthly_allocation
        WHERE client_id=? AND forecast_year=? AND crop_id=?
        """
    cur = conn.execute(sql, (client_id, forecast_year, crop_id))
    cols = [c[0] for c in cur.description]
    rows = cur.fetchall()
    return [dict(zip(cols, row)) for row in rows]

def list_allocation_crop(db_path, client_id, forecast_year, crop_id):
    try:
        with unit_of_work(db_path) as conn:
            result = _get_monthly_allocation_crop(conn, client_id, forecast_year, crop_id)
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
        return {
            OUTCOME: OutcomeKind.UNKNOWN
        }

def _post_monthly_allocation_crop(conn: sqlite3.Connection, client_id, forecast_year, source_id, crop_id, month_ids, percs, modified_by):
    insert_tuples = [(client_id, forecast_year, source_id, crop_id, month_ids[i], percs[i], modified_by) for i in range(len(percs))]
    sql = """
        INSERT INTO monthly_allocation (client_id, forecast_year, source_id, crop_id, month_id, perc, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """
    conn.executemany(
        sql,
        insert_tuples
    )

def _delete_monthly_allocation_crop(conn: sqlite3.Connection, client_id, forecast_year, source_id, crop_id):
    sql = """
        DELETE FROM monthly_allocation
        WHERE client_id=? AND forecast_year=? AND source_id=? AND crop_id=?
        """
    conn.execute(sql, (client_id, forecast_year, source_id, crop_id))

def put_monthly_allocation_crop(db_path, client_id, forecast_year, source_id, crop_id, month_ids, percs, modified_by):
    # Validate before entering the transaction.
    if len(month_ids) != len(percs):
        return {OUTCOME: OutcomeKind.DIFF_PAIRED_ARRAY_LEN}

    if not _validate_months(month_ids):
        return {OUTCOME: OutcomeKind.INVALID_VALUE}

    if any(not _validate_perc(p) for p in percs):
        return {OUTCOME: OutcomeKind.INVALID_PERC}

    try:
        with unit_of_work(db_path) as conn:
            _delete_monthly_allocation_crop(conn, client_id, forecast_year, source_id, crop_id)
            _post_monthly_allocation_crop(conn, client_id, forecast_year, source_id, crop_id, month_ids, percs, modified_by)
        return {
            OUTCOME: OutcomeKind.UPDATED
        }
    except sqlite3.Error as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.BUSY:
            return {OUTCOME: OutcomeKind.DATABASE_BUSY}
        if kind == DBErrorKind.FOREIGN_KEY:
            return {OUTCOME: OutcomeKind.INVALID_REFERENCE}
        if kind == DBErrorKind.UNIQUE:
            return {OUTCOME: OutcomeKind.DUPLICATED}

        return {OUTCOME: OutcomeKind.UNKNOWN}

def put_monthly_allocation_crops(db_path, client_id, forecast_year, source_id, crop_ids, month_ids, percs, modified_by):
    # Validate before entering the transaction.
    if len(month_ids) != len(percs):
        return {OUTCOME: OutcomeKind.DIFF_PAIRED_ARRAY_LEN}

    if not _validate_months(month_ids):
        return {OUTCOME: OutcomeKind.INVALID_VALUE}

    if any(not _validate_perc(p) for p in percs):
        return {OUTCOME: OutcomeKind.INVALID_PERC}

    try:
        with unit_of_work(db_path) as conn:
            for crop_id in crop_ids:
                _delete_monthly_allocation_crop(conn, client_id, forecast_year, source_id, crop_id)
                _post_monthly_allocation_crop(conn, client_id, forecast_year, source_id, crop_id, month_ids, percs, modified_by)
        return {
            OUTCOME: OutcomeKind.UPDATED
        }
    except sqlite3.Error as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.BUSY:
            return {OUTCOME: OutcomeKind.DATABASE_BUSY}
        if kind == DBErrorKind.FOREIGN_KEY:
            return {OUTCOME: OutcomeKind.INVALID_REFERENCE}
        if kind == DBErrorKind.UNIQUE:
            return {OUTCOME: OutcomeKind.DUPLICATED}

        return {OUTCOME: OutcomeKind.UNKNOWN}
