// features/monthly-allocation/cropAllocationApi.test.js

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
    getCropAllocationCoverage,
    getCropAllocation,
    putCropAllocation,
    putCropAllocationAll,
} from './cropAllocationApi.js'
import { ApiError, unknownMutationOutcome } from '../../ApiError'
import { baseURL } from '../config'

// ---------- helpers ----------

const BASE = `${baseURL}/forecast/inputs/monthly-allocations`

const jsonResponse = (status, body) => ({
    status,
    json: async () => body,
})

// A body that is not JSON (e.g. FastAPI's plain-text 500)
const textResponse = (status) => ({
    status,
    json: async () => { throw new SyntaxError('Unexpected token I in JSON') },
})

const errorBody = (code, message = `${code} message`) => ({ detail: { code, message } })

const UNKNOWN = unknownMutationOutcome()
const expectUnknown = (promise) =>
    expect(promise).rejects.toMatchObject({ type: UNKNOWN.type, code: UNKNOWN.code })

const expectNonRetryable = (promise, code, message) =>
    expect(promise).rejects.toSatisfy(err =>
        err instanceof ApiError &&
        err.type === 'non-retryable' &&
        err.code === code &&
        (message === undefined || err.message === message)
    )

const expectReadError = (promise, type, code) =>
    expect(promise).rejects.toSatisfy(err =>
        err instanceof ApiError &&
        err.type === type &&
        err.code === code
    )

// ---------- fixtures ----------

const pair = (crop_id, source_id) => ({ client_id: 1, forecast_year: 2026, crop_id, source_id })

const coverage = [pair(1, 1), pair(1, 2), pair(2, 1)]

const row = (source_id, month_id, perc) => ({
    client_id: 1,
    forecast_year: 2026,
    crop_id: 4,
    source_id,
    month_id,
    perc,
    modified_by: 'zhe',
    modified_at: '2026-12-13T09:00:00',
})

// Two sources for one crop: current production Sep–Nov (40%), fertilizer Apr–May
const cropRows = [row(1, 9, 10), row(1, 10, 20), row(1, 11, 10), row(4, 4, 50), row(4, 5, 50)]

// ---------- reads ----------

const READS = [
    {
        name: 'getCropAllocationCoverage',
        call: () => getCropAllocationCoverage(1, 2026),
        url: `${BASE}/crop-coverage/1/2026`,
        valid: coverage,
        malformed: [pair(1, 1), { crop_id: 2 }],
        single: pair(1, 1),
        type: 'refresh-coverage',
        code: 'COVERAGE_ERROR',
    },
    {
        name: 'getCropAllocation',
        call: () => getCropAllocation(1, 2026, 4),
        url: `${BASE}/crop/1/2026/4`,
        valid: cropRows,
        malformed: [row(1, 9, 10), { ...row(1, 10, 20), crop_id: null }],
        single: row(1, 9, 10),
        type: 'dismiss',
        code: 'REFRESH_ERROR',
    },
]

describe.each(READS)('$name', ({ call, url, valid, malformed, single, type, code }) => {
    let fetchMock

    beforeEach(() => {
        fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('GETs the resource URL with the ids in the path', async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, valid))

        await call()

        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [calledUrl, options] = fetchMock.mock.calls[0]
        expect(calledUrl).toBe(url)
        expect(options?.method ?? 'GET').toBe('GET')
    })

    it('returns the rows unchanged', async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, valid))

        await expect(call()).resolves.toEqual(valid)
    })

    it('returns an empty array as a valid result, not an error', async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, []))

        await expect(call()).resolves.toEqual([])
    })

    it(`rejects a non-array body with ${type} / ${code}`, async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, single))

        await expectReadError(call(), type, code)
    })

    it(`rejects a malformed row with ${type} / ${code}`, async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, malformed))

        await expectReadError(call(), type, code)
    })

    it.each([201, 404, 422, 500])(`rejects status %i with ${type} / ${code}`, async (status) => {
        fetchMock.mockResolvedValue(jsonResponse(status, valid))

        await expectReadError(call(), type, code)
    })

    it(`rejects SERVICE_BUSY with ${type} / ${code} (reads don't distinguish busy)`, async () => {
        fetchMock.mockResolvedValue(jsonResponse(503, errorBody('SERVICE_BUSY')))

        await expectReadError(call(), type, code)
    })

    it(`rejects a network failure with ${type} / ${code}`, async () => {
        fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

        await expectReadError(call(), type, code)
    })

    it(`rejects a non-JSON body with ${type} / ${code}`, async () => {
        fetchMock.mockResolvedValue(textResponse(200))

        await expectReadError(call(), type, code)
    })

    it('keeps the underlying failure as the cause', async () => {
        const failure = new TypeError('Failed to fetch')
        fetchMock.mockRejectedValue(failure)

        await expect(call()).rejects.toMatchObject({ cause: failure })
    })
})

// ---------- writes ----------

const singleRequest = {
    client_id: 1,
    forecast_year: 2026,
    crop_id: 4,
    source_id: 1,
    month_ids: [9, 10, 11],
    percs: [10, 20, 10],
}

const batchRequest = {
    client_id: 1,
    forecast_year: 2026,
    crop_ids: [4, 5, 7],
    source_id: 1,
    month_ids: [9, 10, 11],
    percs: [10, 20, 10],
}

const WRITES = [
    {
        name: 'putCropAllocation',
        put: putCropAllocation,
        request: singleRequest,
        url: `${BASE}/crop`,
        bodyKeys: ['client_id', 'forecast_year', 'crop_id', 'source_id', 'month_ids', 'percs'],
        absentKey: 'crop_ids',
    },
    {
        name: 'putCropAllocationAll',
        put: putCropAllocationAll,
        request: batchRequest,
        url: `${BASE}/crop/all`,
        bodyKeys: ['client_id', 'forecast_year', 'crop_ids', 'source_id', 'month_ids', 'percs'],
        absentKey: 'crop_id',
    },
]

describe.each(WRITES)('$name', ({ put, request, url, bodyKeys, absentKey }) => {
    let fetchMock

    beforeEach(() => {
        fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    describe('request', () => {
        it('PUTs JSON to its route', async () => {
            fetchMock.mockResolvedValue(jsonResponse(200, null))

            await put(request)

            expect(fetchMock).toHaveBeenCalledTimes(1)
            const [calledUrl, options] = fetchMock.mock.calls[0]
            expect(calledUrl).toBe(url)
            expect(options.method).toBe('PUT')
            expect(options.headers['Content-Type']).toBe('application/json')
        })

        it('sends the whole identity and schedule in the body', async () => {
            fetchMock.mockResolvedValue(jsonResponse(200, null))

            await put(request)

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(Object.keys(body).sort()).toEqual([...bodyKeys].sort())
            expect(body).toEqual(request)
            expect(body).not.toHaveProperty(absentKey)
            expect(body).not.toHaveProperty('modified_by')
        })

        it('keeps full precision: 100 / 3 is not rounded to 33.33', async () => {
            const third = 100 / 3
            fetchMock.mockResolvedValue(jsonResponse(200, null))

            await put({ ...request, month_ids: [1, 2, 3], percs: [third, third, third] })

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(body.percs).toEqual([third, third, third])
            expect(body.percs.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 10)
        })

        it('keeps the pairing order of month_ids and percs', async () => {
            fetchMock.mockResolvedValue(jsonResponse(200, null))

            await put({ ...request, month_ids: [3, 5, 9], percs: [5, 25, 70] })

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(body.month_ids).toEqual([3, 5, 9])
            expect(body.percs).toEqual([5, 25, 70])
        })
    })

    describe('200 OK', () => {
        it('resolves with nothing on an empty (null) body', async () => {
            fetchMock.mockResolvedValue(jsonResponse(200, null))

            await expect(put(request)).resolves.toBeUndefined()
        })

        it.each([
            ['an object', {}],
            ['an array', []],
            ['a string', 'ok'],
        ])('treats %s body as an unknown outcome', async (_, body) => {
            fetchMock.mockResolvedValue(jsonResponse(200, body))

            await expectUnknown(put(request))
        })

        it('treats a 201 as an unknown outcome (a replace answers 200)', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, null))

            await expectUnknown(put(request))
        })
    })

    describe('503 Service Unavailable', () => {
        it('maps SERVICE_BUSY to a non-retryable ApiError with the backend message', async () => {
            fetchMock.mockResolvedValue(jsonResponse(503, errorBody('SERVICE_BUSY', 'busy, try again')))

            await expectNonRetryable(put(request), 'SERVICE_BUSY', 'busy, try again')
        })

        it('treats a 503 without the expected body as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(503, {}))

            await expectUnknown(put(request))
        })
    })

    describe('422 Unprocessable Content', () => {
        it.each(['DIFF_PAIRED_ARRAY_LEN', 'INVALID_VALUE', 'INVALID_PERC', 'INVALID_REFERENCE'])(
            'maps %s to a non-retryable ApiError with the backend message',
            async (code) => {
                fetchMock.mockResolvedValue(jsonResponse(422, errorBody(code)))

                await expectNonRetryable(put(request), code, `${code} message`)
            }
        )

        it("maps FastAPI's list-shaped detail to REQUEST_VALIDATION", async () => {
            fetchMock.mockResolvedValue(jsonResponse(422, {
                detail: [{ loc: ['body', 'source_id'], msg: 'Field required', type: 'missing' }],
            }))

            await expectNonRetryable(put(request), 'REQUEST_VALIDATION')
        })

        it('treats a 422 code this route never raises as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(422, errorBody('EXCLUSIVITY_VIOLATION')))

            await expectUnknown(put(request))
        })
    })

    describe('409 Conflict', () => {
        it('maps DUPLICATED_ALLOCATION to a non-retryable ApiError', async () => {
            fetchMock.mockResolvedValue(jsonResponse(409, errorBody('DUPLICATED_ALLOCATION')))

            await expectNonRetryable(put(request), 'DUPLICATED_ALLOCATION', 'DUPLICATED_ALLOCATION message')
        })

        it('treats a 409 without the expected body as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(409, errorBody('DUPLICATED_SOURCE')))

            await expectUnknown(put(request))
        })
    })

    describe('everything else', () => {
        it('treats a network failure as an unknown outcome', async () => {
            fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

            await expectUnknown(put(request))
        })

        it("treats a non-JSON body (FastAPI's plain-text 500) as an unknown outcome", async () => {
            fetchMock.mockResolvedValue(textResponse(500))

            await expectUnknown(put(request))
        })

        it.each([400, 404, 405, 500])('treats an unmapped %i as an unknown outcome', async (status) => {
            fetchMock.mockResolvedValue(jsonResponse(status, errorBody('WHATEVER')))

            await expectUnknown(put(request))
        })

        it('never resolves for a non-200 status', async () => {
            for (const status of [201, 204, 409, 422, 503]) {
                fetchMock.mockResolvedValue(jsonResponse(status, null))
                await expect(put(request)).rejects.toBeDefined()
            }
        })
    })
})