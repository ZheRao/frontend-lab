// features/qbo-actual/qboActualApi.js

import { unknownMutationOutcome, ApiError } from "../../ApiError"
import { baseURL } from "../config"

import { isValidError } from "../helpers"

const isValidQboActual = (actual) => 
    Number.isInteger(actual?.id) && 
    Number.isInteger(actual?.client_id) && 
    Number.isInteger(actual?.fiscal_year) && 
    Number.isInteger(actual?.source_id) && 
    Number.isFinite(actual?.value) && 
    typeof actual?.modified_by === "string" && 
    typeof actual?.modified_at === "string"



export async function getQboActual(client_id, forecast_year){
    try {
        const response = await fetch(`${baseURL}/actuals/qbo/${client_id}/${forecast_year-1}`)

        if (response.status !== 200) {
            throw new Error('Unrecognized status code for fetching QBO actual data.')
        }

        const data = await response.json()

        if (!Array.isArray(data) || !data.every(isValidQboActual)) {
            throw new Error('Unrecognized data shape for received QBO actual data.')
        }

        return data
    } catch (err) {
        throw new ApiError (
            "refresh",
            "REFRESH_ERROR",
            "The QBO actual data could not be retrieved. Please refresh again.",
            { cause: err }
        )
    }
}

export async function postQboActual({ client_id, forecast_year, source_id, value, memo }) {
    const fiscal_year = forecast_year-1   // the same conversion getQboActual uses

    let response 
    let data 
    try {
        response = await fetch(
            `${baseURL}/actuals/qbo`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({client_id, fiscal_year, source_id, value, memo})
            }
        )

        data = await response.json()

    } catch (err) {
        throw unknownMutationOutcome(err)   // either failed to talk to the backend or unable to retrieve response from backend
    }

    if (response.status === 201) {
        if (isValidQboActual(data)) {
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