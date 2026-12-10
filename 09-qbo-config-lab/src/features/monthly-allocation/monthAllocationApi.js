// features/monthly-allocation/monthAllocationApi.js

import { ApiError, unknownMutationOutcome } from '../../ApiError'
import { baseURL } from '../config'

import { isValidError } from '../helpers'

const isValidAllocation = (data) => 
    Number.isInteger(data?.client_id) && 
    Number.isInteger(data?.forecast_year) && 
    Number.isInteger(data?.source_id) &&
    Number.isInteger(data?.month_id) && 
    Number.isFinite(data?.perc) && 
    typeof data?.modified_by === "string" && 
    typeof data?.modified_at === "string"


export async function getMonthlyAllocation(client_id, forecast_year, source_id) {
    try {
        const response = await fetch(`${baseURL}/forecast/inputs/monthly-allocations/${client_id}/${forecast_year}/${source_id}`)

        if (response.status !== 200) {
            throw new Error("Unrecognized status code while fetching monthly allocation")
        }

        const data = await response.json()

        if (!Array.isArray(data) || !data.every(isValidAllocation)) {
            throw new Error("Unrecognized response data from fetching monthly allocation")
        }

        return data 
    } catch (err) {
        throw new ApiError(
            "refresh",
            "REFRESH_ERROR",
            "The monthly allocation data could not be retrieved. Please refresh again.",
            { cause: err }
        )
    }
}


export async function putMonthlyAllocation({ client_id, forecast_year, source_id, month_ids, percs }) {
    let response
    let data
    try {
        response = await fetch(
            `${baseURL}/forecast/inputs/monthly-allocations/${client_id}/${forecast_year}/${source_id}`,
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ month_ids, percs })   // ids live in the URL, not the body
            }
        )

        data = await response.json()

    } catch (err) {
        throw unknownMutationOutcome(err)   // either failed to talk to the backend or unable to retrieve response from backend
    }

    if (response.status === 200) {
        // the new schedule: one row per non-zero month
        if (Array.isArray(data) && data.every(isValidAllocation)) {
            return data
        } else {
            throw unknownMutationOutcome()  // unrecognized JSON response
        }
    } else if (response.status === 503) {
        if (isValidError(data, "SERVICE_BUSY")) {
            throw new ApiError(
                "non-retryable",
                "SERVICE_BUSY",
                data.detail.message
            )
        } else {
            throw unknownMutationOutcome()
        }
    } else if (response.status === 422) {
        if (isValidError(data, "DIFF_PAIRED_ARRAY_LEN")) {
            throw new ApiError(
                "non-retryable",
                "DIFF_PAIRED_ARRAY_LEN",
                data.detail.message
            )
        } else if (isValidError(data, "INVALID_VALUE")) {
            throw new ApiError(
                "non-retryable",
                "INVALID_VALUE",
                data.detail.message
            )
        } else if (isValidError(data, "INVALID_PERC")) {
            throw new ApiError(
                "non-retryable",
                "INVALID_PERC",
                data.detail.message
            )
        } else if (isValidError(data, "INVALID_REFERENCE")) {
            throw new ApiError(
                "non-retryable",
                "INVALID_REFERENCE",
                data.detail.message
            )
        } else if (Array.isArray(data?.detail)) {
            // FastAPI's own validation: missing field or wrong type, list-shaped detail
            throw new ApiError(
                "non-retryable",
                "REQUEST_VALIDATION",
                "The request was rejected before processing: a field is missing or has the wrong type. Please contact the admin with the exact steps you took."
            )
        } else {
            throw unknownMutationOutcome()
        }
    } else if (response.status === 409) {
        if (isValidError(data, "DUPLICATED_ALLOCATION")) {
            throw new ApiError(
                "non-retryable",
                "DUPLICATED_ALLOCATION",
                data.detail.message
            )
        } else {
            throw unknownMutationOutcome()
        }
    } else {
        throw unknownMutationOutcome()  // any other status: outcome unknown
    }
}