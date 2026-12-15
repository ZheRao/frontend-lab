// features/monthly-allocation/cropAllocationApi.js

import { ApiError, unknownMutationOutcome } from '../../ApiError'
import { baseURL } from '../config'

import { isValidError } from '../helpers'

const ALLOCATIONS_URL = `${baseURL}/forecast/inputs/monthly-allocations`

const isValidCoveragePair = (data) =>
    Number.isInteger(data?.client_id) &&
    Number.isInteger(data?.forecast_year) &&
    Number.isInteger(data?.crop_id) &&
    Number.isInteger(data?.source_id)

const isValidCropAllocation = (data) =>
    Number.isInteger(data?.client_id) &&
    Number.isInteger(data?.forecast_year) &&
    Number.isInteger(data?.crop_id) &&
    Number.isInteger(data?.source_id) &&
    Number.isInteger(data?.month_id) &&
    Number.isFinite(data?.perc) &&
    typeof data?.modified_by === "string" &&
    typeof data?.modified_at === "string"


// ---------- reads ----------

// Distinct (crop_id, source_id) pairs for one client + forecast year.
// An empty array is valid: nothing is configured yet.
export async function getCropAllocationCoverage(client_id, forecast_year) {
    try {
        const response = await fetch(`${ALLOCATIONS_URL}/crop-coverage/${client_id}/${forecast_year}`)

        if (response.status !== 200) {
            throw new Error("Unrecognized status code while fetching crop allocation coverage")
        }

        const data = await response.json()

        if (!Array.isArray(data) || !data.every(isValidCoveragePair)) {
            throw new Error("Unrecognized response data from fetching crop allocation coverage")
        }

        return data
    } catch (err) {
        throw new ApiError(
            "refresh-coverage",
            "COVERAGE_ERROR",
            "Allocation coverage could not be retrieved, so missing-allocation badges are hidden.",
            { cause: err }
        )
    }
}

// Every allocation row for one crop, across all sources.
// An empty array is valid: no source is configured for this crop yet.
export async function getCropAllocation(client_id, forecast_year, crop_id) {
    try {
        const response = await fetch(`${ALLOCATIONS_URL}/crop/${client_id}/${forecast_year}/${crop_id}`)

        if (response.status !== 200) {
            throw new Error("Unrecognized status code while fetching crop monthly allocation")
        }

        const data = await response.json()

        if (!Array.isArray(data) || !data.every(isValidCropAllocation)) {
            throw new Error("Unrecognized response data from fetching crop monthly allocation")
        }

        return data
    } catch (err) {
        throw new ApiError(
            "dismiss",
            "REFRESH_ERROR",
            "The crop's monthly allocation could not be retrieved. Close this message and open Allocation again.",
            { cause: err }
        )
    }
}


// ---------- writes ----------

// Both replace routes answer an empty 200 (FastAPI serializes `return` as JSON null)
// and share the same error codes, so they share the interpretation.
function interpretReplaceResponse(response, data) {
    if (response.status === 200) {
        if (data === null) {
            return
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

// Replace one crop's schedule for one source.
export async function putCropAllocation({ client_id, forecast_year, crop_id, source_id, month_ids, percs }) {
    let response
    let data
    try {
        response = await fetch(
            `${ALLOCATIONS_URL}/crop`,
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ client_id, forecast_year, crop_id, source_id, month_ids, percs })
            }
        )

        data = await response.json()

    } catch (err) {
        throw unknownMutationOutcome(err)   // either failed to talk to the backend or unable to retrieve response from backend
    }

    return interpretReplaceResponse(response, data)
}

// Replace one source's schedule for every crop in crop_ids, in one transaction.
export async function putCropAllocationAll({ client_id, forecast_year, crop_ids, source_id, month_ids, percs }) {
    let response
    let data
    try {
        response = await fetch(
            `${ALLOCATIONS_URL}/crop/all`,
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ client_id, forecast_year, crop_ids, source_id, month_ids, percs })
            }
        )

        data = await response.json()

    } catch (err) {
        throw unknownMutationOutcome(err)
    }

    return interpretReplaceResponse(response, data)
}