// features/debt-schedule/debtScheduleApi.test.js
//
// Adapter tests for the Debt Schedule API module (Vitest).
// fetch is replaced per test, so no backend is needed.
//
// ADAPT before running:
//   - Assumes ApiError exposes `type`, `code` and `message`. If your field names
//     differ, change the toMatchObject keys.
//   - Assumes the response checks use isValidDebtSchedule(data) on a single object
//     and Array.isArray(data?.loans) in isValidDebtSchedule (the two fixes).

import { afterEach, describe, expect, it, vi } from "vitest"

import { ApiError, unknownMutationOutcome } from "../../ApiError"
import { baseURL } from "../config"
import {
    getDebtSchedule,
    postDebtSchedule,
    patchDebtSchedule,
    deleteDebtSchedule,
} from "./debtScheduleApi"

const COLLECTION_URL = `${baseURL}/forecast/inputs/debt-schedules`
const SCOPE_URL = `${COLLECTION_URL}/7/2027`
const LOAN_URL = `${COLLECTION_URL}/7/2027/12`

const UNKNOWN = unknownMutationOutcome()

const VALIDATION_CODES = [
    "DIFF_PAIRED_ARRAY_LEN",
    "INVALID_VALUE",
    "INVALID_PERC",
    "INVALID_REFERENCE",
    "INVALID_NAME",
]

function validDataset() {
    return {
        client_id: 7,
        forecast_year: 2027,
        loans: [
            {
                loan_id: 12,
                source_id: 43,
                loan_name: "Equipment Loan #001",
                memo: "John Deere combine",
                principal_outstanding: 250000,
                interest_rate: 5.5,
                interest_included: true,
                payments: { "3": 15000, "9": 15000 },
            },
        ],
        summary: { total_scheduled_payments: 30000, unaccounted_interest: 0 },
    }
}

function mockFetchResponse(status, body) {
    const fetchMock = vi.fn().mockResolvedValue({
        status,
        json: () => Promise.resolve(body),
    })
    vi.stubGlobal("fetch", fetchMock)
    return fetchMock
}

function mockFetchRejects() {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"))
    vi.stubGlobal("fetch", fetchMock)
    return fetchMock
}

function mockFetchNonJson(status) {
    const fetchMock = vi.fn().mockResolvedValue({
        status,
        json: () => Promise.reject(new SyntaxError("Unexpected token <")),
    })
    vi.stubGlobal("fetch", fetchMock)
    return fetchMock
}

function errorBody(code) {
    return { detail: { code, message: `message for ${code}` } }
}

const postArgs = {
    client_id: 7,
    forecast_year: 2027,
    source_id: 43,
    loan_name: "Equipment Loan #001",
    memo: "John Deere combine",
    principal_outstanding: 250000,
    interest_rate: 5.5,
    interest_included: true,
    month_ids: [3, 9],
    amounts: [15000, 15000],
}

const patchArgs = {
    client_id: 7,
    forecast_year: 2027,
    loan_id: 12,
    source_id: 44,
    loan_name: "Renamed loan",
    memo: null,
    principal_outstanding: 100000,
    interest_rate: 4,
    interest_included: false,
    month_ids: [6],
    amounts: [2500.5],
}

afterEach(() => {
    vi.unstubAllGlobals()
})

// --- getDebtSchedule ---------------------------------------------------------

describe("getDebtSchedule", () => {
    it("requests the scope path and returns the dataset on 200", async () => {
        const fetchMock = mockFetchResponse(200, validDataset())

        const result = await getDebtSchedule({ client_id: 7, forecast_year: 2027 })

        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock.mock.calls[0][0]).toBe(SCOPE_URL)
        expect(result).toEqual(validDataset())
    })

    it("accepts an empty scope", async () => {
        const empty = {
            client_id: 7,
            forecast_year: 2027,
            loans: [],
            summary: { total_scheduled_payments: 0, unaccounted_interest: 0 },
        }
        mockFetchResponse(200, empty)

        await expect(getDebtSchedule({ client_id: 7, forecast_year: 2027 })).resolves.toEqual(empty)
    })

    it.each([
        ["missing summary", (d) => { delete d.summary }],
        ["missing loans", (d) => { delete d.loans }],
        ["non-numeric total", (d) => { d.summary.total_scheduled_payments = "30000" }],
        ["interest_included as 0/1", (d) => { d.loans[0].interest_included = 1 }],
        ["loan without loan_id", (d) => { delete d.loans[0].loan_id }],
        ["array instead of object", null],
    ])("throws REFRESH_ERROR on a malformed 200 body (%s)", async (_label, mutate) => {
        const body = mutate === null ? [validDataset()] : validDataset()
        if (mutate) mutate(body)
        mockFetchResponse(200, body)

        await expect(getDebtSchedule({ client_id: 7, forecast_year: 2027 })).rejects.toMatchObject({
            type: "refresh",
            code: "REFRESH_ERROR",
        })
    })

    it("throws REFRESH_ERROR on a non-200 status", async () => {
        mockFetchResponse(503, errorBody("SERVICE_BUSY"))

        await expect(getDebtSchedule({ client_id: 7, forecast_year: 2027 })).rejects.toMatchObject({
            type: "refresh",
            code: "REFRESH_ERROR",
        })
    })

    it("throws REFRESH_ERROR when the request fails", async () => {
        mockFetchRejects()

        const promise = getDebtSchedule({ client_id: 7, forecast_year: 2027 })

        await expect(promise).rejects.toBeInstanceOf(ApiError)
        await expect(promise).rejects.toMatchObject({ type: "refresh", code: "REFRESH_ERROR" })
    })
})

// --- postDebtSchedule --------------------------------------------------------

describe("postDebtSchedule", () => {
    it("posts the loan as JSON to the collection path and returns the dataset on 201", async () => {
        const fetchMock = mockFetchResponse(201, validDataset())

        const result = await postDebtSchedule(postArgs)

        const [url, options] = fetchMock.mock.calls[0]
        expect(url).toBe(COLLECTION_URL)
        expect(options.method).toBe("POST")
        expect(options.headers["Content-Type"]).toBe("application/json")
        expect(JSON.parse(options.body)).toEqual(postArgs)
        expect(result).toEqual(validDataset())
    })

    it("throws REFRESH_ERROR on a malformed 201 body", async () => {
        mockFetchResponse(201, { client_id: 7 })

        await expect(postDebtSchedule(postArgs)).rejects.toMatchObject({
            type: "refresh",
            code: "REFRESH_ERROR",
        })
    })

    it.each(VALIDATION_CODES)("maps 422 %s to a non-retryable error with the backend message", async (code) => {
        mockFetchResponse(422, errorBody(code))

        await expect(postDebtSchedule(postArgs)).rejects.toMatchObject({
            type: "non-retryable",
            code,
            message: `message for ${code}`,
        })
    })

    it("maps 409 DUPLICATED", async () => {
        mockFetchResponse(409, errorBody("DUPLICATED"))

        await expect(postDebtSchedule(postArgs)).rejects.toMatchObject({ code: "DUPLICATED" })
    })

    it("maps 503 SERVICE_BUSY", async () => {
        mockFetchResponse(503, errorBody("SERVICE_BUSY"))

        await expect(postDebtSchedule(postArgs)).rejects.toMatchObject({ code: "SERVICE_BUSY" })
    })

    it("treats a 422 with an unrecognised code as an unknown outcome", async () => {
        mockFetchResponse(422, errorBody("SOMETHING_ELSE"))

        await expect(postDebtSchedule(postArgs)).rejects.toMatchObject({ type: UNKNOWN.type, code: UNKNOWN.code })
    })

    it("treats a 422 from request validation (detail list) as an unknown outcome", async () => {
        mockFetchResponse(422, { detail: [{ loc: ["body", "loan_name"], msg: "Field required" }] })

        await expect(postDebtSchedule(postArgs)).rejects.toMatchObject({ type: UNKNOWN.type, code: UNKNOWN.code })
    })

    it("treats any other status as an unknown outcome", async () => {
        mockFetchResponse(500, { detail: "Internal Server Error" })

        await expect(postDebtSchedule(postArgs)).rejects.toMatchObject({ type: UNKNOWN.type, code: UNKNOWN.code })
    })

    it("treats a failed request as an unknown outcome", async () => {
        mockFetchRejects()

        await expect(postDebtSchedule(postArgs)).rejects.toMatchObject({ type: UNKNOWN.type, code: UNKNOWN.code })
    })

    it("treats a non-JSON response as an unknown outcome", async () => {
        mockFetchNonJson(500)

        await expect(postDebtSchedule(postArgs)).rejects.toMatchObject({ type: UNKNOWN.type, code: UNKNOWN.code })
    })
})

// --- patchDebtSchedule -------------------------------------------------------

describe("patchDebtSchedule", () => {
    it("patches the loan path with the full loan state and no scope fields", async () => {
        const fetchMock = mockFetchResponse(200, validDataset())

        const result = await patchDebtSchedule(patchArgs)

        const [url, options] = fetchMock.mock.calls[0]
        expect(url).toBe(LOAN_URL)
        expect(options.method).toBe("PATCH")
        expect(options.headers["Content-Type"]).toBe("application/json")
        expect(JSON.parse(options.body)).toEqual({
            source_id: 44,
            loan_name: "Renamed loan",
            memo: null,
            principal_outstanding: 100000,
            interest_rate: 4,
            interest_included: false,
            month_ids: [6],
            amounts: [2500.5],
        })
        expect(result).toEqual(validDataset())
    })

    it("throws REFRESH_ERROR on a malformed 200 body", async () => {
        mockFetchResponse(200, [validDataset()])

        await expect(patchDebtSchedule(patchArgs)).rejects.toMatchObject({
            type: "refresh",
            code: "REFRESH_ERROR",
        })
    })

    it.each(VALIDATION_CODES)("maps 422 %s to a non-retryable error", async (code) => {
        mockFetchResponse(422, errorBody(code))

        await expect(patchDebtSchedule(patchArgs)).rejects.toMatchObject({ type: "non-retryable", code })
    })

    it("maps 404 NOT_FOUND", async () => {
        mockFetchResponse(404, errorBody("NOT_FOUND"))

        await expect(patchDebtSchedule(patchArgs)).rejects.toMatchObject({ code: "NOT_FOUND" })
    })

    it("maps 503 SERVICE_BUSY", async () => {
        mockFetchResponse(503, errorBody("SERVICE_BUSY"))

        await expect(patchDebtSchedule(patchArgs)).rejects.toMatchObject({ code: "SERVICE_BUSY" })
    })

    it("treats 409 as an unknown outcome (update never returns DUPLICATED)", async () => {
        mockFetchResponse(409, errorBody("DUPLICATED"))

        await expect(patchDebtSchedule(patchArgs)).rejects.toMatchObject({ type: UNKNOWN.type, code: UNKNOWN.code })
    })

    it("treats a failed request as an unknown outcome", async () => {
        mockFetchRejects()

        await expect(patchDebtSchedule(patchArgs)).rejects.toMatchObject({ type: UNKNOWN.type, code: UNKNOWN.code })
    })
})

// --- deleteDebtSchedule ------------------------------------------------------

describe("deleteDebtSchedule", () => {
    const deleteArgs = { client_id: 7, forecast_year: 2027, loan_id: 12 }

    it("sends DELETE to the loan path without a body and returns the dataset on 200", async () => {
        const fetchMock = mockFetchResponse(200, validDataset())

        const result = await deleteDebtSchedule(deleteArgs)

        const [url, options] = fetchMock.mock.calls[0]
        expect(url).toBe(LOAN_URL)
        expect(options.method).toBe("DELETE")
        expect(options.body).toBeUndefined()
        expect(result).toEqual(validDataset())
    })

    it("throws REFRESH_ERROR on a malformed 200 body", async () => {
        mockFetchResponse(200, { loans: [] })

        await expect(deleteDebtSchedule(deleteArgs)).rejects.toMatchObject({
            type: "refresh",
            code: "REFRESH_ERROR",
        })
    })

    it("maps 404 NOT_FOUND", async () => {
        mockFetchResponse(404, errorBody("NOT_FOUND"))

        await expect(deleteDebtSchedule(deleteArgs)).rejects.toMatchObject({ type: "non-retryable", code: "NOT_FOUND" })
    })

    it("maps 503 SERVICE_BUSY", async () => {
        mockFetchResponse(503, errorBody("SERVICE_BUSY"))

        await expect(deleteDebtSchedule(deleteArgs)).rejects.toMatchObject({ code: "SERVICE_BUSY" })
    })

    it("treats 422 as an unknown outcome (delete has no validation errors)", async () => {
        mockFetchResponse(422, errorBody("INVALID_VALUE"))

        await expect(deleteDebtSchedule(deleteArgs)).rejects.toMatchObject({ type: UNKNOWN.type, code: UNKNOWN.code })
    })

    it("treats a failed request as an unknown outcome", async () => {
        mockFetchRejects()

        await expect(deleteDebtSchedule(deleteArgs)).rejects.toMatchObject({ type: UNKNOWN.type, code: UNKNOWN.code })
    })
})