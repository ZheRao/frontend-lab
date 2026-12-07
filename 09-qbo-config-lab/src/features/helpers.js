// features/helpers.js

export function urlStates ({ rawClientId, clientList, rawForecastYear, yearList, rawRevisionId, revisionList }) {
    const clientId = rawClientId === null ? null : Number(rawClientId)
    const forecastYear = rawForecastYear === null ? null : Number(rawForecastYear)
    const revisionId = rawRevisionId === null ? null : Number(rawRevisionId)
    if (!clientId || !forecastYear) {
        return 'partial'
    } else if (!(clientList.includes(clientId)) || !(yearList.includes(forecastYear)) || !(revisionList.includes(revisionId))) {
        return 'invalid'
    } else {
        return 'valid'
    }
}


const dateFormatter = new Intl.DateTimeFormat("en-CA", {
    dateStyle: "medium",
    timeStyle: "short"
})

export function formatDate(isoString) {
    return dateFormatter.format(new Date(isoString))
}


// helpers - transform [{col1, col2, col3, ...}] into {coln: {col1, col2, col3, ...}}
export function transformCatalog({ catalog, col }) {
    return Object.fromEntries(
        catalog.map(c => [
            c[col],     // e.g., catalog[0].id
            c           // e.g., catalog[0]
        ])
    )
}

export function formatValue(value) {
    const decimals = Number.isInteger(value) ? 0 : 2
    return new Intl.NumberFormat("en-CA", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    }).format(value)
}

export const isValidError = (parsedError, errorCode) => 
    parsedError?.detail?.code === errorCode &&
    typeof parsedError?.detail?.message === "string"