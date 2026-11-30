# app/conventions.py

from enum import StrEnum

class DBErrorKind(StrEnum):
    """
    Database-neutral classification of a driver exception
    """
    UNIQUE = "unique"
    NOT_NULL = "not_null"
    FOREIGN_KEY = "foreign_key"
    BUSY = "busy"
    NEGATIVE_PERC = "negative_perc"
    EXCLUSIVITY = "exclusivity"
    UNRECOGNIZED = "unrecognized"

class OutcomeKind(StrEnum):
    """
    Backend-Database communication outcomes
    """
    REFRESHED = "refreshed"
    CREATED = "created"
    DUPLICATED = "duplicated"
    INVALID_NAME = "invalid_name"
    INVALID_VALUE = "invalid_value"
    INVALID_PERC = "invalid_percentage"
    EXCLUSIVITY_VIOLATION = "exclusivity_violation"
    DATABASE_BUSY = "database_busy"
    NOT_FOUND = "not_found"
    UPDATED = "updated"
    DELETED = "deleted"
    REFERENCED = "referenced"
    INVALID_REFERENCE = "invalid_reference"
    DIFF_PAIRED_ARRAY_LEN = "different_paired_array_lenth"
    EMPTY_INPUT = "empty_input"
    UNKNOWN = "unknown"

class BackendKeys(StrEnum):
    """
    Backend-Database communication JSON keys
    """
    OUTCOME = "outcome"
    RESULT = "result"
    VIOLATION_DETAIL = "violation_detail"