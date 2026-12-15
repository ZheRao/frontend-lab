// features/sources/sourcesApi.js

import { ApiError } from "../../ApiError"
import { baseURL } from "../config"

const isValidSources = (source) => 
    Number.isInteger(source?.id) && 
    Number.isInteger(source?.cash_flow_category_id) && 
    Number.isInteger(source?.config_source_id) && 
    typeof source?.name === "string" &&
    typeof source?.name_standardized === "string" &&
    typeof source?.is_positive_signed === "boolean" && 
    typeof source?.modified_by === "string" && 
    typeof source?.modified_at === "string"

export async function getSources() {
    try {
        const response = await fetch(`${baseURL}/definitions/sources`)

        if (response.status !== 200) {
            throw new Error('Unrecognized status code when fetching sources.')
        }

        const data = await response.json()

        if (!Array.isArray(data) || !data.every(isValidSources)) {
            throw new Error('Unrecognized sources data shape.')
        }

        return data 
    } catch(err) {
        throw new ApiError(
            "refresh",
            "REFRESH_ERROR",
            "The source data could not be retrieved. Please refresh again.",
            { cause: err }
        )
    }
}