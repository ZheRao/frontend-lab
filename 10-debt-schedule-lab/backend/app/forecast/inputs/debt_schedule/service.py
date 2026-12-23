# app/forecast/inputs/debt_schedule/service.py

import sqlite3 

from app.db.sqlite_connection import unit_of_work
import app.config as config 
from app.conventions import DBErrorKind, OutcomeKind, BackendKeys
from app.db.sqlite_errors import translate_sqlite_error
from app.forecast.inputs.monthly_allocation.service import _post_monthly_allocations_no_crop

OUTCOME = BackendKeys.OUTCOME
RESULT = BackendKeys.RESULT 

DEBT_SOURCE_IDS = {
    "capital_leases": 42,
    "equipment_debt": 43,
    "land_building_debt": 44,
    "interest_loans_leases": 27
}

#   --- GET debt schedule     ----------------------------------------------------------------

def _get_debt_schedule(
    conn: sqlite3.Connection,
    client_id,
    forecast_year
):
    sql="""
        SELECT loan_id, client_id, forecast_year, source_id, loan_name, memo, principal_outstanding, interest_rate, interest_included
        FROM debt_schedule
        WHERE client_id = ? AND forecast_year = ?
        ORDER BY principal_outstanding DESC, loan_id DESC
        """
    cur = conn.execute(sql, (client_id, forecast_year))
    cols = [c[0] for c in cur.description]
    rows = cur.fetchall()
    return [dict(zip(cols, row)) for row in rows]

def _get_debt_schedule_payments(
    conn: sqlite3.Connection,
    client_id,
    forecast_year
):
    sql="""
        SELECT p.loan_id, p.month_id, p.amount
        FROM debt_schedule_payments AS p 
        INNER JOIN debt_schedule AS d
            ON p.loan_id = d.loan_id
        WHERE d.client_id = ? AND d.forecast_year = ?
        """
    cur = conn.execute(sql, (client_id, forecast_year))
    cols = [c[0] for c in cur.description]
    rows = cur.fetchall()
    return [dict(zip(cols, row)) for row in rows]


def _assemble_debt_schedules(conn, client_id, forecast_year):
    # setup
    total_payment = 0
    unaccounted_interest = 0
    # gather data
    loans = _get_debt_schedule(conn, client_id, forecast_year)
    payments = _get_debt_schedule_payments(conn, client_id, forecast_year)

    # create keyed loans (referencing from original loans) for attaching payments
    loans_keyed = {}
    for loan in loans:
        loan["payments"] = {}
        loan_id = str(loan["loan_id"])
        loans_keyed[loan_id] = loan 
        if not loan["interest_included"]: 
            unaccounted_interest += (loan["principal_outstanding"] / 100 * loan["interest_rate"])

    # attach payments
    for p in payments:
        amount = p["amount"]
        loans_keyed[str(p["loan_id"])]["payments"][str(p["month_id"])] = amount 
        total_payment += amount 

    return {
        "client_id": client_id,
        "forecast_year": forecast_year,
        "loans": loans,
        "summary": {
            "total_scheduled_payments": total_payment,
            "unaccounted_interest": unaccounted_interest
        }
    }



def list_debt_schedules(
    db_path,
    client_id,
    forecast_year
):
    try:
        with unit_of_work(db_path) as conn:
            results = _assemble_debt_schedules(conn, client_id, forecast_year)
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
        return { OUTCOME: OutcomeKind.UNKNOWN }

#   --- automatic consolidated    -----------------------------------------------------------------------


def _get_rev_1_id(conn: sqlite3.Connection):
    sql = """
        SELECT id FROM revisions
        WHERE revision_order = 1
        """
    result = conn.execute(sql).fetchone()[0]
    return result

def _delete_qbo_debt_sources(conn:sqlite3.Connection, client_id, forecast_year):
    sql = """
        DELETE FROM qbo_configurations
        WHERE client_id = ? AND forecast_year = ? AND source_id = ?
        """
    arg_tuples = [(client_id, forecast_year, source_id) for source_id in DEBT_SOURCE_IDS.values()]
    conn.executemany(sql, arg_tuples)

def _post_qbo_debt_sources(
    conn:sqlite3.Connection, 
    client_id, 
    forecast_year, 
    source_ids,
    values
):
    if len(source_ids) != len(values):
        # error when source array length differs from value array length
        return {
            OUTCOME: OutcomeKind.DIFF_PAIRED_ARRAY_LEN
        }
    debt_sources = DEBT_SOURCE_IDS.values()
    for source_id in source_ids:
        if source_id not in debt_sources:
            # error when source array contains non debt sources
            return {
                OUTCOME: OutcomeKind.INVALID_REFERENCE
            }
    rev_1_id = _get_rev_1_id(conn)
    arg_tuples = [(client_id, forecast_year, source_ids[i], rev_1_id, values[i], "Auto inserted by Debt Schedule System", "system") for i in range(len(values))]
    sql = """
        INSERT INTO qbo_configurations (client_id, forecast_year, source_id, revision_id, current_value, memo, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """
    conn.executemany(sql, arg_tuples)

def _delete_allocation_debt_sources(conn:sqlite3.Connection, client_id, forecast_year):
    sql = """
        DELETE FROM monthly_allocation
        WHERE client_id = ? AND forecast_year = ? AND source_id = ? AND crop_id IS NULL
        """
    arg_tuples = [(client_id, forecast_year, source_id) for source_id in DEBT_SOURCE_IDS.values()]
    conn.executemany(sql, arg_tuples)

def _post_allocation_debt_sources(
    conn: sqlite3.Connection,
    client_id,
    forecast_year,
    source_ids,
    month_id_lists,
    perc_lists
):
    # number of sources must match
    if (len(source_ids) != len(month_id_lists)) or (len(source_ids) != len(perc_lists)):
        return {
            OUTCOME: OutcomeKind.DIFF_PAIRED_ARRAY_LEN
        }
    debt_sources = DEBT_SOURCE_IDS.values()
    for source_id in source_ids:
        if source_id not in debt_sources:
            # error when source array contains non debt sources
            return {
                OUTCOME: OutcomeKind.INVALID_REFERENCE
            }
    for i in range(len(perc_lists)):
        # for each source, number of months and percentages must match
        if len(month_id_lists[i]) != len(perc_lists[i]):
            return { OUTCOME: OutcomeKind.DIFF_PAIRED_ARRAY_LEN }
        _post_monthly_allocations_no_crop(
            conn,
            client_id,
            forecast_year,
            source_ids[i],
            month_id_lists[i],
            perc_lists[i],
            "system"
        )

def _orchestrate_consolidation(conn:sqlite3.Connection, client_id, forecast_year):
    record = _assemble_debt_schedules(conn, client_id, forecast_year)
    # decompose for [sources ...], [[months_1 ...], ...], [[percs_1, ...], ...]
    # first get {source_id1: {month_id1: amount, month_id2: amount, ...}, ...}
    
    # accumulate monthly payments per source
    accumulated = {}
    for loan in record["loans"]:
        source_id = str(loan["source_id"])
        if not accumulated.get(source_id): 
            accumulated[source_id] = {}
        for month_id, amount in loan["payments"].items():
            if not accumulated[source_id].get(month_id):
                accumulated[source_id][month_id] = amount 
            else:
                accumulated[source_id][month_id] += amount

    # decompose accumulated payments into paired arrays
    sources_list = []
    sources_total_list = []
    months_list = []
    percs_list = []

    for source, payments in accumulated.items():

        # exclude zero-valued monthly payments
        payments = {
            month_id: amount 
            for month_id, amount in payments.items()
            if amount > 0
        }

        total = sum(payments.values())

        # exclude sources without scheduled cash outflow
        if total == 0: continue 

        sources_list.append(int(source))
        sources_total_list.append(total)

        months_list.append([
            int(month) for month in payments.keys()
        ])

        percs_list.append([
            amount / total * 100 for amount in payments.values()
        ])

    # add unaccounted interest entries
    unaccounted_interest = record["summary"]["unaccounted_interest"]
    if unaccounted_interest > 0:
        sources_list.append(DEBT_SOURCE_IDS["interest_loans_leases"])
        sources_total_list.append(unaccounted_interest)
        months_list.append(list(range(1,13)))
        percs_list.append([100/12] * 12)

    # PUT QBO config
    _delete_qbo_debt_sources(conn, client_id, forecast_year)
    request_result = _post_qbo_debt_sources(
        conn, 
        client_id, 
        forecast_year, 
        sources_list,
        sources_total_list
    )
    # if post request encounters an error, return the outcome
    if request_result is not None:
        return request_result

    # PUT monthly allocation no crop
    _delete_allocation_debt_sources(conn, client_id, forecast_year)
    request_result = _post_allocation_debt_sources(
        conn,
        client_id,
        forecast_year,
        sources_list,
        months_list,
        percs_list
    )
    if request_result is not None:
        return request_result

    return record

    


# note: no refresh after write, as write -> refresh -> consolidate -> return refreshed results


#   --- debt schedule operations    --------------------------------------------------------------------------------------------

def _delete_debt_schedule_payments(conn:sqlite3.Connection, loan_id):
    sql = """
        DELETE FROM debt_schedule_payments
        WHERE loan_id=?
        """
    conn.execute(sql, (loan_id, ))

def _post_debt_schedule_payments(
    conn:sqlite3.Connection,
    loan_id,
    month_ids,
    amounts,
    modified_by
):
    arg_tuples = [(loan_id, month_ids[i], amounts[i], modified_by) for i in range(len(month_ids))]
    sql="""
        INSERT INTO debt_schedule_payments (loan_id, month_id, amount, modified_by)
        VALUES (?, ?, ?, ?)
        """
    conn.executemany(sql, arg_tuples)

def _post_debt_schedule(
    conn:sqlite3.Connection,
    client_id,
    forecast_year,
    source_id,
    loan_name,
    memo,
    principal_outstanding,
    interest_rate,
    interest_included,
    modified_by
):
    sql="""
        INSERT INTO debt_schedule (client_id, forecast_year, source_id, loan_name, memo, principal_outstanding, interest_rate, interest_included, modified_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING loan_id
        """
    cur = conn.execute(sql, (client_id, forecast_year, source_id, loan_name, memo, principal_outstanding, interest_rate, interest_included, modified_by))
    loan_id = cur.fetchone()[0]
    return loan_id

def _patch_debt_schedule(
    conn:sqlite3.Connection,
    client_id,
    forecast_year,
    loan_id,
    source_id,
    loan_name,
    memo,
    principal_outstanding,
    interest_rate,
    interest_included,
    modified_by
):
    sql="""
        UPDATE debt_schedule
        SET source_id = ?,
            loan_name = ?,
            memo = ?,
            principal_outstanding = ?,
            interest_rate = ?,
            interest_included = ?,
            modified_by = ?,
            modified_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE client_id = ? AND forecast_year = ? AND loan_id = ?
        """
    cur = conn.execute(sql, (source_id, loan_name, memo, principal_outstanding, interest_rate, interest_included, modified_by, client_id, forecast_year, loan_id))
    return cur.rowcount

def _delete_debt_schedule(conn:sqlite3.Connection, client_id, forecast_year, loan_id):
    sql="""
        DELETE FROM debt_schedule
        WHERE client_id = ? AND forecast_year = ? AND loan_id = ?
        """
    cur = conn.execute(sql, (client_id, forecast_year, loan_id))
    return cur.rowcount
    # have foreign key delete cascade on payments, so no need to delete the payments

class ConsolidationError(Exception):
    def __init__(self, outcome):
        super().__init__("Debt consolidation failed")
        self.outcome = outcome

class LoanNotFoundError(Exception):
    pass

def _check_months(month_ids):
    """each between 1 and 12; no duplicates"""
    if len(set(month_ids)) != len(month_ids): return False 
    return all(1 <= m <= 12 for m in month_ids)

def _preflight(
    month_ids,
    amounts,
    interest_included,
    principal_outstanding,
    interest_rate,
    source_id,
    loan_name
):
    if len(month_ids) != len(amounts):
        return {OUTCOME: OutcomeKind.DIFF_PAIRED_ARRAY_LEN}

    if not _check_months(month_ids):
        return {OUTCOME: OutcomeKind.INVALID_VALUE}

    if not all(a > 0 for a in amounts):
        return {OUTCOME: OutcomeKind.INVALID_VALUE}

    if not month_ids and interest_included:
        return {OUTCOME: OutcomeKind.INVALID_VALUE}

    if (principal_outstanding<0) or (interest_included not in [0, 1]):
        return {OUTCOME: OutcomeKind.INVALID_VALUE}

    if not (0 <= interest_rate <= 100):
        return {OUTCOME: OutcomeKind.INVALID_PERC}

    if (
        source_id not in DEBT_SOURCE_IDS.values()
        or source_id == DEBT_SOURCE_IDS["interest_loans_leases"]
    ):
        return {OUTCOME: OutcomeKind.INVALID_REFERENCE}

    if loan_name.strip() == '':
        return {OUTCOME: OutcomeKind.INVALID_NAME}

def post_debt_schedule(
    db_path,
    client_id,
    forecast_year,
    source_id,
    loan_name,
    memo,
    principal_outstanding,
    interest_rate,
    interest_included,
    modified_by,
    month_ids,
    amounts,
):
    check = _preflight(month_ids,amounts,interest_included,principal_outstanding,interest_rate,source_id,loan_name)
    if check is not None:
        return check

    # start unit of transaction
    try:
        with unit_of_work(db_path) as conn:
            # create debt schedule identity and obtain loan_id
            loan_id = _post_debt_schedule(
                conn, client_id, forecast_year, source_id, loan_name, memo,
                principal_outstanding, interest_rate, interest_included, modified_by
            )
            # create loan payments
            _post_debt_schedule_payments(
                conn, loan_id, month_ids, amounts, modified_by
            )
            # consolidate
            results = _orchestrate_consolidation(conn, client_id, forecast_year)
            if OUTCOME in results:
                raise ConsolidationError(results)
            
        return {
            OUTCOME: OutcomeKind.CREATED,
            RESULT: results 
        }
    
    except ConsolidationError as err:
        return err.outcome
    
    except sqlite3.Error as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.BUSY:
            return {OUTCOME: OutcomeKind.DATABASE_BUSY}
        elif kind == DBErrorKind.FOREIGN_KEY:
            return {OUTCOME: OutcomeKind.INVALID_REFERENCE}
        elif kind == DBErrorKind.UNIQUE:
            return {OUTCOME:OutcomeKind.DUPLICATED}
        return {OUTCOME: OutcomeKind.UNKNOWN}

def patch_debt_schedule(
    db_path,
    client_id,
    forecast_year,
    loan_id,
    source_id,
    loan_name,
    memo,
    principal_outstanding,
    interest_rate,
    interest_included,
    modified_by,
    month_ids,
    amounts
):
    check = _preflight(month_ids,amounts,interest_included,principal_outstanding,interest_rate,source_id,loan_name)
    if check is not None:
        return check 

    try:
        with unit_of_work(db_path) as conn:
            # modify the loan identity
            rowcount = _patch_debt_schedule(
                conn, client_id, forecast_year, loan_id, source_id, loan_name, memo, principal_outstanding,
                interest_rate, interest_included, modified_by 
            )
            # raise if loan not found, cancel subsequent change and rollback
            if rowcount == 0:
                raise LoanNotFoundError()
            # delete loan's previous payment schedule
            _delete_debt_schedule_payments(conn, loan_id)
            # insert loan's new payment schedule
            _post_debt_schedule_payments(conn, loan_id, month_ids, amounts, modified_by)
            # consolidate
            results = _orchestrate_consolidation(conn, client_id, forecast_year)
            # raise if consolidation errored
            if OUTCOME in results:
                raise ConsolidationError(results)

        return {
            OUTCOME: OutcomeKind.UPDATED,
            RESULT: results
        }

    except LoanNotFoundError:
        return {OUTCOME: OutcomeKind.NOT_FOUND}

    except ConsolidationError as err:
        return err.outcome
    
    except sqlite3.Error as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.BUSY:
            return {OUTCOME: OutcomeKind.DATABASE_BUSY}
        elif kind == DBErrorKind.FOREIGN_KEY:
            # change source_id, check reference
            return {OUTCOME: OutcomeKind.INVALID_REFERENCE}
        return {OUTCOME: OutcomeKind.UNKNOWN}

def delete_debt_schedule(db_path, client_id, forecast_year, loan_id):
    try:
        with unit_of_work(db_path) as conn:
            # delete debt schedule identity, and FK cascade will delete the payments
            rowcount = _delete_debt_schedule(conn, client_id, forecast_year, loan_id)
            # if NOT FOUND, raise, cancel subsequent consolidation and rollback, although nothing is affected
            if rowcount == 0:
                raise LoanNotFoundError()
            # consolidate
            results = _orchestrate_consolidation(conn, client_id, forecast_year)
            # raise if consolidation errored
            if OUTCOME in results:
                raise ConsolidationError(results)

        return {
            OUTCOME: OutcomeKind.DELETED,
            RESULT: results 
        }

    except LoanNotFoundError:
        return {OUTCOME: OutcomeKind.NOT_FOUND}

    except ConsolidationError as err:
        return err.outcome
    
    except sqlite3.Error as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.BUSY:
            return {OUTCOME: OutcomeKind.DATABASE_BUSY}
        return {OUTCOME: OutcomeKind.UNKNOWN}