// features/qbo-actual/qboActualApi.js

import { unknownMutationOutcome, ApiError } from "../../ApiError"
import { baseURL } from "../config"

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