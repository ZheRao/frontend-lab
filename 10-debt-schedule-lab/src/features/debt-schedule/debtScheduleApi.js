// features/debt-schedule/debtScheduleApi.js

import { unknownMutationOutcome, ApiError } from "../../ApiError"
import { baseURL } from "../config"

import { isValidError } from "../helpers"

const isValidPayments = (payments) =>
    payments !== null &&
    typeof payments === "object" &&
    !Array.isArray(payments) &&
    Object.entries(payments).every(([month, amount]) =>
        /^(?:[1-9]|1[0-2])$/.test(month) &&
        Number.isFinite(amount)
    )

const isValidLoan = (p) => 
    Number.isInteger(p?.loan_id) && 
    Number.isInteger(p?.source_id) && 
    typeof p?.loan_name === "string" &&
    Number.isFinite(p?.principal_outstanding) && 
    Number.isFinite(p?.interest_rate) && 
    typeof p?.interest_included === 'boolean' && 
    isValidPayments(p?.payments)


const isValidDebtSchedule = (data) => 
    Number.isInteger(data?.client_id) &&
    Number.isInteger(data?.forecast_year) && 
    Array.isArray(data?.loans) && 
    data.loans.every(isValidLoan) && 
    Number.isFinite(data?.summary?.total_scheduled_payments) && 
    Number.isFinite(data?.summary?.unaccounted_interest)

export async function getDebtSchedule({client_id, forecast_year}) {
    try {
        const response = await fetch(`${baseURL}/forecast/inputs/debt-schedules/${client_id}/${forecast_year}`)

        if (response.status !== 200) {
            throw new Error("Unrecognized status code when fetching debt schedule data.")
        }

        const data = await response.json()

        if (!isValidDebtSchedule(data)) {
            throw new Error("Unrecognized response shape for fetching debt schedule data.")
        }

        return data 
    } catch (err) {
        throw new ApiError(
            "refresh",
            "REFRESH_ERROR",
            "The Debt Schedule data could not be retrieved. Please refresh again.",
            { cause: err }
        )
    }
}

const inspectError = (data, err_types) => {
    for (const err_type of err_types) {
        if (isValidError(data, err_type)) {
            throw new ApiError(
                "non-retryable",
                err_type,
                data.detail.message
            )
        }
    }
    throw unknownMutationOutcome()
}

export async function postDebtSchedule({
    client_id, forecast_year, source_id, loan_name, memo, principal_outstanding, interest_rate, interest_included, month_ids, amounts
}) {
    let response 
    let data 
    try {
        response = await fetch(
            `${baseURL}/forecast/inputs/debt-schedules`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({client_id, forecast_year, source_id, loan_name, memo, principal_outstanding, interest_rate, interest_included, month_ids, amounts})
            }
        )

        data = await response.json()

    } catch (err) {
        throw unknownMutationOutcome(err)   // either failed to talk to the backend or unable to retrieve response from backend
    }

    if (response.status === 201) {
        if (isValidDebtSchedule(data)) {
            return data
        } else {
            throw new ApiError(
                "refresh",
                "REFRESH_ERROR",
                "The Debt Schedule data returned is malformed. Please refresh and confirm whether operation succeeded."
            )
        }
    } else if (response.status === 503) {
        inspectError(data, ["SERVICE_BUSY"])
    } else if (response.status === 422) {
        inspectError(data, ["DIFF_PAIRED_ARRAY_LEN", "INVALID_VALUE", "INVALID_PERC", "INVALID_REFERENCE", "INVALID_NAME"])
    } else if (response.status === 409) {
        inspectError(data, ["DUPLICATED"])
    } else {
        throw unknownMutationOutcome() // any other status: outcome unknown
    }
}

export async function patchDebtSchedule({
    client_id, forecast_year, loan_id, source_id, loan_name, memo, principal_outstanding, interest_rate, interest_included, month_ids, amounts
}) {
    let response
    let data
    try {
        response = await fetch(
            `${baseURL}/forecast/inputs/debt-schedules/${client_id}/${forecast_year}/${loan_id}`,
            {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({source_id, loan_name, memo, principal_outstanding, interest_rate, interest_included, month_ids, amounts})
            }
        )

        data = await response.json()

    } catch (err) {
        throw unknownMutationOutcome(err)   // either failed to talk to the backend or unable to retrieve response from backend
    }

    if (response.status === 200) {
        if (isValidDebtSchedule(data)) {
            return data
        } else {
            throw new ApiError(
                "refresh",
                "REFRESH_ERROR",
                "The Debt Schedule data returned is malformed. Please refresh and confirm whether operation succeeded."
            )
        }
    } else if (response.status === 503) {
        inspectError(data, ["SERVICE_BUSY"])
    } else if (response.status === 422) {
        inspectError(data, ["DIFF_PAIRED_ARRAY_LEN", "INVALID_VALUE", "INVALID_PERC", "INVALID_REFERENCE", "INVALID_NAME"])
    } else if (response.status === 404) {
        inspectError(data, ["NOT_FOUND"])
    } else {
        throw unknownMutationOutcome() // any other status: outcome unknown
    }
}

export async function deleteDebtSchedule({ client_id, forecast_year, loan_id }) {
    let response
    let data
    try {
        response = await fetch(
            `${baseURL}/forecast/inputs/debt-schedules/${client_id}/${forecast_year}/${loan_id}`,
            {
                method: "DELETE"
            }
        )

        data = await response.json()

    } catch (err) {
        throw unknownMutationOutcome(err)   // either failed to talk to the backend or unable to retrieve response from backend
    }

    if (response.status === 200) {
        if (isValidDebtSchedule(data)) {
            return data
        } else {
            throw new ApiError(
                "refresh",
                "REFRESH_ERROR",
                "The Debt Schedule data returned is malformed. Please refresh and confirm whether operation succeeded."
            )
        }
    } else if (response.status === 503) {
        inspectError(data, ["SERVICE_BUSY"])
    } else if (response.status === 404) {
        inspectError(data, ["NOT_FOUND"])
    } else {
        throw unknownMutationOutcome() // any other status: outcome unknown
    }
}
