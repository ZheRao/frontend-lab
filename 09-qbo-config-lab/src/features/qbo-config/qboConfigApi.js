// features/qbo-config/qboConfigApi.js

import { unknownMutationOutcome, ApiError } from "../../ApiError"
import { baseURL } from "../config"


const isValidQboConfig = (config) => 
    Number.isInteger(config?.id) && 
    Number.isInteger(config?.client_id) && 
    Number.isInteger(config?.forecast_year) &&
    Number.isInteger(config?.source_id) &&
    Number.isInteger(config?.revision_id) &&
    typeof config?.modified_by === "string" && 
    typeof config?.modified_at === "string"

const isValidError = (parsedError, errorCode) => 
    parsedError?.detail?.code === errorCode &&
    typeof parsedError?.detail?.message === "string"




export async function postBatchInit({
    client_id,
    forecast_year,
    source_ids
}) {
    let response 
    let data
    try {
        response = await fetch (
            `${baseURL}/forecast/inputs/qbo/init-sources`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({client_id, forecast_year, source_ids})
            }
        )

        data = await response.json()
    } catch(err) {
        throw unknownMutationOutcome(err)   // either failed to talk to the backend or unable to retrieve response from backend
    }

    if (response.status === 201) {
        // expect source ids as a list
        if (Array.isArray(data) && data.every(Number.isInteger)) {
            return data
        } else {
            throw unknownMutationOutcome()  // status code says CREATED, but JSON is malformed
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
        if (isValidError(data, "EXCLUSIVITY_VIOLATION")) {
            throw new ApiError(
                "non-retryable",
                "EXCLUSIVITY_VIOLATION",
                data.detail.message
            )
        } else if (isValidError(data, "EMPTY_INPUT")) {
            throw new ApiError(
                "non-retryable",
                "EMPTY_INPUT",
                data.detail.message
            )
        } else if (isValidError(data, "INVALID_REFERENCE")) {
            throw new ApiError(
                "non-retryable",
                "INVALID_REFERENCE",
                data.detail.message
            )
        } else if (Array.isArray(data?.detail)) {
            throw new ApiError(
                "non-retryable",
                "REQUEST_VALIDATION",
                "One of client_id, forecast_year, source_ids has been rejected by the backend, please contact the admin with the exact scenario you are working with."
            )
        } else {
            throw unknownMutationOutcome()
        }
    } else if (response.status === 409) {
        if (isValidError(data, "DUPLICATED_SOURCE")) {
            throw new ApiError(
                "non-retryable",
                "DUPLICATED_SOURCE",
                data.detail.message
            )
        } else {
            throw unknownMutationOutcome()
        }
    } else {
        throw unknownMutationOutcome()
    }
}

export async function getQboConfig(client_id, forecast_year) {
    try {
        const response = await fetch(`${baseURL}/forecast/inputs/qbo/configurations/${client_id}/${forecast_year}`)

        if (response.status !== 200) {
            throw new Error("Unrecognized status code for fetching QBO config data.")
        }

        const data = await response.json()

        if (!Array.isArray(data) || !data.every(isValidQboConfig)) {
            throw new Error("Unrecognized response shape for fetching QBO config data.")
        }

        return data
    } catch (err) {
        throw new ApiError(
            "refresh",
            "REFRESH_ERROR",
            "The QBO config data could not be retrieved. Please refresh again.",
            { cause: err }
        )
    }
}

export async function postQboConfig({ client_id, forecast_year, source_id, revision_id, perc_change, current_value, memo }) {
    let response 
    let data 
    try {
        response = await fetch(
            `${baseURL}/forecast/inputs/qbo/configurations`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({client_id, forecast_year, source_id, revision_id, perc_change, current_value, memo})
            }
        )

        data = await response.json()

    } catch (err) {
        throw unknownMutationOutcome(err)   // either failed to talk to the backend or unable to retrieve response from backend
    }

    if (response.status === 201) {
        if (isValidQboConfig(data)) {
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
        if (isValidError(data, "INVALID_REFERENCE")) {
            throw new ApiError(
                "non-retryable",
                "INVALID_REFERENCE",
                data.detail.message
            )
        } else if (isValidError(data, "EXCLUSIVITY_VIOLATION")) {
            throw new ApiError(
                "non-retryable",
                "EXCLUSIVITY_VIOLATION",
                data.detail.message
            )
        } else if (isValidError(data, "INVALID_PERC")) {
            throw new ApiError(
                "non-retryable",
                "INVALID_PERC",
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
    } else {
        throw unknownMutationOutcome()  // any other status: outcome unknown
    }
}