# app/forecast/inputs/qbo/service_init.py

import sqlite3

from app.forecast.inputs.monthly_allocation.service import _post_monthly_allocations_no_crop, _get_monthly_allocation_no_crop
from app.forecast.inputs.qbo.service import _post_qbo_config, _get_qbo_config
from app.actuals.qbo.service import _post_qbo_actual, _get_qbo_actual
from app.db.sqlite_connection import unit_of_work
from app.db.sqlite_errors import translate_sqlite_error

from app.conventions import BackendKeys, DBErrorKind, OutcomeKind

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT
VIOLATION = BackendKeys.VIOLATION_DETAIL

# preflight: for given client + forecast year + list of sources
#   check qbo actuals for fiscal year = forecast year - 1, in which none of the target sources appear in the qbo actuals returned
#   check qbo config, in which none of the target sources appear in the qbo config results returned
#   for each source, check monthly allocation, and ensure the list returned as empty

# this batch initialization takes an array of source_ids, then for each source_id
#   create qbo actual with fiscal_year as forecast year - 1, value 0, memo, 'batch initialization'
#   create qbo config with revision_order 1, perc_change 2.5, current_value null, memo 'batch initialization'
#   for each source, create even monthly percentage (12 rows total)

def _preflight(conn, client_id, forecast_year, source_ids):
    """
    Check:
        - len(source_ids) > 0
        - no duplicated ids in source_ids
        - qbo actuals for given client_id and fiscal_year (forecast_year-1) doesn't contain any of the source_ids
        - qbo configs for given client_id and forecast_year doesn't contain any of the source_ids
        - monthly allocation for each client_id, forecast_year, source_id returns empty
    """
    # pre check
    if len(source_ids) < 1:
        return {
            OUTCOME: OutcomeKind.EMPTY_INPUT
        }
    elif len(set(source_ids)) != len(source_ids):
        return {
            OUTCOME: OutcomeKind.DUPLICATED
        }
    # qbo actuals check
    qbo_actual_results = _get_qbo_actual(conn, client_id, forecast_year-1) 
    violations = list(set(source_ids).intersection(set([record["source_id"] for record in qbo_actual_results])))
    if len(violations) > 0:
        return {
            OUTCOME: OutcomeKind.EXCLUSIVITY_VIOLATION,
            VIOLATION: {
                "qbo_actual": violations
            }
        }
    # qbo config check
    qbo_config_results = _get_qbo_config(conn, client_id, forecast_year)
    violations = list(set(source_ids).intersection(set([record["source_id"] for record in qbo_config_results])))
    if len(violations) > 0:
        return {
            OUTCOME: OutcomeKind.EXCLUSIVITY_VIOLATION,
            VIOLATION: {
                "qbo_config": violations
            }
        }
    # monthly allocation check
    for sid in source_ids:
        monthly_allocation_result = _get_monthly_allocation_no_crop(conn, client_id, forecast_year, sid)
        if len(monthly_allocation_result) > 0:
            return {
                OUTCOME: OutcomeKind.EXCLUSIVITY_VIOLATION,
                VIOLATION: {
                    "monthly_allocation": sid
                }
            }

def _get_revision_1_id(conn):
    cur = conn.execute("SELECT id FROM revisions WHERE revision_order = 1")
    row = cur.fetchone()
    if row is None:
        return None
    return row[0]


def batch_init(db_path, client_id, forecast_year, source_ids, modified_by):
    try:
        with unit_of_work(db_path) as conn:
            pre_flight = _preflight(conn, client_id, forecast_year, source_ids)
            if pre_flight is not None:
                return pre_flight
            revision_1_id = _get_revision_1_id(conn)
            for sid in source_ids:
                _post_qbo_actual(conn,
                                 client_id,
                                 fiscal_year=forecast_year-1,
                                 source_id=sid,
                                 value=0,
                                 modified_by=modified_by,
                                 memo='batch initialization')
                _post_qbo_config(conn,
                                 client_id,
                                 forecast_year,
                                 source_id=sid,
                                 revision_id=revision_1_id,
                                 perc_change=2.5,
                                 current_value=None,
                                 modified_by=modified_by,
                                 memo='batch initialization')
                _post_monthly_allocations_no_crop(conn, client_id, forecast_year,
                                                  source_id=sid,
                                                  month_ids = range(1,13,1),
                                                  percs=[100/12]*12,
                                                  modified_by=modified_by)
        return {
            OUTCOME: OutcomeKind.CREATED,
            RESULT: source_ids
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
        elif kind == DBErrorKind.FOREIGN_KEY:
            return {
                OUTCOME: OutcomeKind.INVALID_REFERENCE
            }
        elif kind == DBErrorKind.UNIQUE:
            return {
                OUTCOME: OutcomeKind.DUPLICATED
            }
        return {
            OUTCOME: OutcomeKind.UNKNOWN
        }


    
