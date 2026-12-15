// features/cash-flow-categories/cashFlowCatApi.js

import { ApiError } from "../../ApiError"
import { baseURL } from "../config"

const isValidCFCat = (cat) => 
    Number.isInteger(cat?.id) && 
    typeof cat?.name === "string" && 
    typeof cat?.name_standardized === "string" &&
    typeof cat?.modified_by === "string" && 
    typeof cat?.modified_at === "string"


export async function getCFCategory() {
    try {
        const response = await fetch(`${baseURL}/definitions/cash-flow-categories`)

        if (response.status !== 200) {
            throw new Error('Unrecognized status code when fetching cash flow categories.')
        }

        const data = await response.json()

        if (!Array.isArray(data) || !data.every(isValidCFCat)) {
            throw new Error('Unrecognized cash flow data shape.')
        }

        return data
    } catch (err) {
        throw new ApiError(
            "refresh",
            "REFRESH_ERROR",
            "The cash flow category data could not be retrieved. Please refresh again.",
            { cause: err }
        )
    }
}