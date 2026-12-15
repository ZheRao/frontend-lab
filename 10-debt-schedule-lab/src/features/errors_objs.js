// features/qbo-config/errors.js

export const UNKNOWN_ERROR = {
    type: "unknown",
    code: "UNKNOWN_ERROR",
    title: "Operation Outcome Unknown",
    message: "The server may have completed the operation. Refresh before attempting another change.",
    recovery: "refresh"
}