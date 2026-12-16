# app/clients/service.py

from app.conventions import BackendKeys, OutcomeKind, DBErrorKind
from app.db.sqlite_connection import unit_of_work
from app.db.sqlite_errors import translate_sqlite_error # SQLite-specific
from app.clients.naming import string_normalize

import time

def client_list(db_path:str) -> dict[str,list[dict[str,str|int]]|str]:
    query = """
        SELECT id, name, fiscal_year_end, modified_by
        FROM clients
        ORDER BY name
    """
    try:
        with unit_of_work(db_path) as conn:
            cur = conn.execute(query)
            cols = [c[0] for c in cur.description]
            rows = cur.fetchall()
            return {
                BackendKeys.OUTCOME: OutcomeKind.REFRESHED,
                BackendKeys.RESULT: [dict(zip(cols, row)) for row in rows]
            }
    except Exception as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.BUSY:
            return {
                BackendKeys.OUTCOME: OutcomeKind.DATABASE_BUSY
            }
        return {
            BackendKeys.OUTCOME: OutcomeKind.UNKNOWN
        }


def append_client(db_path:str, name: str, fiscal_year_end:int, modified_by: str) -> dict[str, dict[str,str|int]|str]:
    name_standardized = string_normalize(name)
    if name_standardized == "":
        return {
            BackendKeys.OUTCOME: OutcomeKind.INVALID_NAME
        }
    if not (1 <= fiscal_year_end <= 12):
        return {
            BackendKeys.OUTCOME: OutcomeKind.INVALID_VALUE
        }
    try:
        with unit_of_work(db_path) as conn:
            # time.sleep(5)
            sql = """
                INSERT INTO clients (name, name_standardized, fiscal_year_end, modified_by) 
                VALUES (?, ?, ?, ?)
                RETURNING id, name, fiscal_year_end, modified_by
            """
            cur = conn.execute(sql, (name.strip(), name_standardized, fiscal_year_end, modified_by))
            cols = [c[0] for c in cur.description]
            row = cur.fetchall()
        return {
            BackendKeys.OUTCOME: OutcomeKind.CREATED,
            BackendKeys.RESULT: dict(zip(cols, row[0]))
        }
    except BaseException as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.UNIQUE:
            return {
                BackendKeys.OUTCOME: OutcomeKind.DUPLICATED
            }
        elif kind == DBErrorKind.BUSY:
            return {
                BackendKeys.OUTCOME: OutcomeKind.DATABASE_BUSY
            }
        return {
            BackendKeys.OUTCOME: OutcomeKind.UNKNOWN
        }

def modify_client(db_path: str, client_id: int, name: str, fiscal_year_end:int, modified_by: str) -> dict[str, dict[str,str|int]|str]:
    name_standardized = string_normalize(name)
    if name_standardized == "":
        return {
            BackendKeys.OUTCOME: OutcomeKind.INVALID_NAME
        }
    if not (1 <= fiscal_year_end <= 12):
        return {
            BackendKeys.OUTCOME: OutcomeKind.INVALID_VALUE
        }
    try:
        with unit_of_work(db_path) as conn:
            cur = conn.execute(
                """
                UPDATE clients
                SET name=?, name_standardized=?, fiscal_year_end=?, modified_by=?, modified_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                WHERE id=?
                RETURNING id, name, fiscal_year_end, modified_by
                """,
                (name.strip(), name_standardized, fiscal_year_end, modified_by, client_id)
            )
            cols = [c[0] for c in cur.description]
            rows = cur.fetchall()
        if not rows:
            return {
                BackendKeys.OUTCOME: OutcomeKind.NOT_FOUND
            }
        else:
            return {
                BackendKeys.OUTCOME: OutcomeKind.UPDATED,
                BackendKeys.RESULT: dict(zip(cols, rows[0]))
            }
    except Exception as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.UNIQUE:
            return {
                BackendKeys.OUTCOME: OutcomeKind.DUPLICATED
            }
        elif kind == DBErrorKind.BUSY:
            return {
                BackendKeys.OUTCOME: OutcomeKind.DATABASE_BUSY
            }
        return {
            BackendKeys.OUTCOME: OutcomeKind.UNKNOWN
        }

def remove_client(db_path: str, client_id: int) -> dict[str, dict[str,int]|str]:
    try:
        with unit_of_work(db_path) as conn:
            cur = conn.execute(
                """
                DELETE FROM clients
                WHERE id = ?
                RETURNING id
                """,
                (client_id, )
            )
            cols = [c[0] for c in cur.description]
            rows = cur.fetchall()
        if not rows:
            return {
                BackendKeys.OUTCOME: OutcomeKind.NOT_FOUND
            }
        else:
            return {
                BackendKeys.OUTCOME: OutcomeKind.DELETED,
                BackendKeys.RESULT: dict(zip(cols, rows[0]))
            }
    except Exception as err:
        kind = translate_sqlite_error(err)
        if kind == DBErrorKind.FOREIGN_KEY:
            return {
                BackendKeys.OUTCOME: OutcomeKind.REFERENCED
            }
        elif kind == DBErrorKind.BUSY:
            return {
                BackendKeys.OUTCOME: OutcomeKind.DATABASE_BUSY
            }
        return {
            BackendKeys.OUTCOME: OutcomeKind.UNKNOWN
        }