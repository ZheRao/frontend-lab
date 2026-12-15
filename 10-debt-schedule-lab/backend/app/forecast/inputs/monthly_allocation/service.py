# app/forecast/inputs/monthly_allocation/service.py

import sqlite3 

from app.db.sqlite_connection import unit_of_work
from app.db.sqlite_errors import translate_sqlite_error

from app.conventions import DBErrorKind, BackendKeys, OutcomeKind

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT

# intended workflow: 
#   initialization:
#       even distribution across all months (12 inserts, same perc), percentages written to DB
#       even distribution across selecated months (variable amount of inserts, same perc, supply months where perc should be present), percentages written to DB
#       manual mode (variable amount of inserts, varying perc, supply same length of month array and percentage array), user manuall add a month, edit percentage, no percentages written to DB
#   important:
#       add, update, delete of month and percentages are only available in the manual mode
#       every mode will have a save button at the frontend, and clicking it would delete old records after user proceed with switch after warning
#       no 100% checker on initial release
#       even distirbution initialization on batch initialization, per source

# also important:
#   actual SQL statments distinguishes no-crop vs. with-crop
#   services does not, later on, add a parameter 'has_crop' to choose which SQL helper to call

def _validate_perc(perc):
    """perc must be between 0 and 100"""
    if perc < 0 or perc > 100:
        return False
    return True 

def _validate_month(month):
    """month_id must be between 1 and 12"""
    if month < 1 or month > 12:
        return False 
    return True

def _validate_months(month_ids):
    """at least one month; easch between 1 and 12; no duplicates"""
    if not month_ids: return False 
    if len(set(month_ids)) != len(month_ids): return False 
    return all(1 <= m <= 12 for m in month_ids)

def _get_monthly_allocation_no_crop(conn, client_id, forecast_year, source_id):
    sql = """
        SELECT client_id, forecast_year, source_id, month_id, perc, modified_by, modified_at
        FROM monthly_allocation
        WHERE client_id = ? AND forecast_year = ? AND source_id = ? AND crop_id IS NULL
        ORDER BY month_id
        """
    cur = conn.execute(sql, (client_id, forecast_year, source_id))
    cols = [c[0] for c in cur.description]
    rows = cur.fetchall()
    return [dict(zip(cols, row)) for row in rows]

def list_monthly_allocation(db_path, client_id, forecast_year, source_id):
    try:
        with unit_of_work(db_path) as conn:
            result = _get_monthly_allocation_no_crop(conn, client_id, forecast_year, source_id)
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
            OUTCOME:OutcomeKind.UNKNOWN
        }

def _patch_monthly_allocation_no_crop(conn, client_id, forecast_year, source_id, month_id, perc, modified_by):
    sql = """
        UPDATE monthly_allocation 
        SET perc = ?, modified_by = ?, modified_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE client_id = ? AND forecast_year = ? AND source_id = ? AND month_id = ? AND crop_id IS NULL
        RETURNING client_id, forecast_year, source_id, month_id, perc, modified_by, modified_at
        """
    cur = conn.execute(sql, (perc, modified_by, client_id, forecast_year, source_id, month_id))
    cols = [c[0] for c in cur.description]
    row = cur.fetchall()
    return dict(zip(cols, row[0])) if row else None

def modify_monthly_allocation(db_path, client_id, forecast_year, source_id, month_id, perc, modified_by):
    # note: no before-after-same-identity integrity check as management don't care about reliability
    if not _validate_month(month_id):
        return {
            OUTCOME: OutcomeKind.INVALID_VALUE
        }
    if not _validate_perc(perc):
        return {
            OUTCOME: OutcomeKind.INVALID_PERC    
        }
    try:
        with unit_of_work(db_path) as conn:
            result = _patch_monthly_allocation_no_crop(conn, client_id, forecast_year, source_id, month_id, perc, modified_by)
            if not result:
                return {
                    OUTCOME: OutcomeKind.NOT_FOUND
                }
        return {
            OUTCOME: OutcomeKind.UPDATED,
            RESULT: result
        }
    except sqlite3.Error as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.BUSY:
            return {
                OUTCOME: OutcomeKind.DATABASE_BUSY
            }
        elif kind == DBErrorKind.UNIQUE:
            return {
                OUTCOME: OutcomeKind.DUPLICATED
            }
        return {
            OUTCOME:OutcomeKind.UNKNOWN
        }

def _post_monthly_allocations_no_crop(conn, client_id, forecast_year, source_id, month_ids, percs, modified_by):
    # called during batch initialization or switching allocation modes (from even distributed to manual percentage edit), warn, switch would delete old records
    # use executemany with SELECT afterwards for now, postgreSQL will have returning option for it
    insert_tuples = [(client_id, forecast_year, source_id, month_ids[i], percs[i]) for i in range(len(percs))]
    sql = """
        INSERT INTO monthly_allocation (client_id, forecast_year, source_id, month_id, perc, modified_by)
        VALUES (?, ?, ?, ?, ?, ?)
        """
    conn.executemany(
        sql,
        [t + (modified_by,) for t in insert_tuples]
    )
    return _get_monthly_allocation_no_crop(conn, client_id, forecast_year, source_id)

def insert_monthly_allocation(db_path, client_id, forecast_year, source_id, month_ids, percs, modified_by):
    if len(month_ids) != len(percs):
        return {
            OUTCOME: OutcomeKind.DIFF_PAIRED_ARRAY_LEN
        }
    for month in month_ids:
        if not _validate_month(month):
            return {
                OUTCOME: OutcomeKind.INVALID_VALUE    
            }
    for perc in percs:
        if not _validate_perc(perc):
            return {
                OUTCOME: OutcomeKind.INVALID_PERC    
            }
    try:
        with unit_of_work(db_path) as conn:
            result = _post_monthly_allocations_no_crop(conn, client_id, forecast_year, source_id, month_ids, percs, modified_by)
            if len(result) != len(percs):
                return {
                    OUTCOME: OutcomeKind.UNKNOWN
                }
        return {
            OUTCOME: OutcomeKind.CREATED,
            RESULT: result
        }
    except sqlite3.Error as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.UNIQUE:
            return {
                OUTCOME: OutcomeKind.DUPLICATED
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

def _delete_monthly_allocation_no_crop(conn, client_id, forecast_year, source_id):
    sql = """
        DELETE FROM monthly_allocation
        WHERE client_id = ? AND forecast_year = ? AND source_id = ? AND crop_id IS NULL
        RETURNING client_id, forecast_year, source_id
        """
    cur = conn.execute(sql, (client_id, forecast_year, source_id))
    cols = [c[0] for c in cur.description]
    row = cur.fetchall()
    return dict(zip(cols, row[0])) if row else None

def remove_monthly_allocation(db_path, client_id, forecast_year, source_id):
    try:
        with unit_of_work(db_path) as conn:
            result = _delete_monthly_allocation_no_crop(conn, client_id, forecast_year, source_id)
            if not result:
                return {
                    OUTCOME: OutcomeKind.NOT_FOUND
                }
        return {
            OUTCOME: OutcomeKind.DELETED,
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
                OUTCOME: OutcomeKind.REFERENCED
            }
        return {
            OUTCOME: OutcomeKind.UNKNOWN
        }

def replace_monthly_allocation(
    db_path,
    client_id,
    forecast_year,
    source_id,
    month_ids,
    percs,
    modified_by,
):
    # Validate before entering the transaction.
    if len(month_ids) != len(percs):
        return {OUTCOME: OutcomeKind.DIFF_PAIRED_ARRAY_LEN}

    if not _validate_months(month_ids):
        return {OUTCOME: OutcomeKind.INVALID_VALUE}

    if any(not _validate_perc(p) for p in percs):
        return {OUTCOME: OutcomeKind.INVALID_PERC}

    try:
        with unit_of_work(db_path) as conn:
            _delete_monthly_allocation_no_crop(
                conn, client_id, forecast_year, source_id
            )

            result = _post_monthly_allocations_no_crop(
                conn,
                client_id,
                forecast_year,
                source_id,
                month_ids,
                percs,
                modified_by,
            )

        return {
            OUTCOME: OutcomeKind.UPDATED,
            RESULT: result,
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