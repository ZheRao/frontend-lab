// features/monthly-allocation/monthAllocationApi.test.js

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { putMonthlyAllocation } from './monthAllocationApi.js'
import { ApiError, unknownMutationOutcome } from '../../ApiError'
import { baseURL } from '../config'

// ---------- helpers ----------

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

// ---------- fixtures ----------

// Spread over Apr–Jul: only non-zero months are sent
const request = {
    client_id: 1,
    forecast_year: 2026,
    source_id: 3,
    month_ids: [4, 5, 6, 7],
    percs: [25, 25, 25, 25],
}

const row = (month_id, perc) => ({
    client_id: 1,
    forecast_year: 2026,
    source_id: 3,
    month_id,
    perc,
    modified_by: 'zhe',
    modified_at: '2026-12-09T09:00:00',
})

const newSchedule = [row(4, 25), row(5, 25), row(6, 25), row(7, 25)]

// ---------- tests ----------

describe('putMonthlyAllocation', () => {
    let fetchMock

    beforeEach(() => {
        fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    describe('request', () => {
        it('PUTs to the schedule URL, with the ids in the path', async () => {
            fetchMock.mockResolvedValue(jsonResponse(200, newSchedule))

            await putMonthlyAllocation(request)

            expect(fetchMock).toHaveBeenCalledTimes(1)
            const [url, options] = fetchMock.mock.calls[0]
            expect(url).toBe(`${baseURL}/forecast/inputs/monthly-allocations/1/2026/3`)
            expect(options.method).toBe('PUT')
            expect(options.headers['Content-Type']).toBe('application/json')
        })

        it('sends only month_ids and percs in the body', async () => {
            fetchMock.mockResolvedValue(jsonResponse(200, newSchedule))

            await putMonthlyAllocation(request)

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(body).toEqual({ month_ids: [4, 5, 6, 7], percs: [25, 25, 25, 25] })
            expect(body).not.toHaveProperty('client_id')
            expect(body).not.toHaveProperty('modified_by')
        })

        it('keeps full precision: 100 / 3 is not rounded to 33.33', async () => {
            const third = 100 / 3
            fetchMock.mockResolvedValue(jsonResponse(200, [row(1, third), row(2, third), row(3, third)]))

            await putMonthlyAllocation({ ...request, month_ids: [1, 2, 3], percs: [third, third, third] })

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(body.percs).toEqual([third, third, third])
            expect(body.percs.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 10)
        })

        it('keeps the pairing order of month_ids and percs', async () => {
            fetchMock.mockResolvedValue(jsonResponse(200, [row(3, 5), row(5, 25), row(9, 70)]))

            await putMonthlyAllocation({ ...request, month_ids: [3, 5, 9], percs: [5, 25, 70] })

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(body.month_ids).toEqual([3, 5, 9])
            expect(body.percs).toEqual([5, 25, 70])
        })
    })

    describe('200 OK', () => {
        it('returns the new schedule', async () => {
            fetchMock.mockResolvedValue(jsonResponse(200, newSchedule))

            await expect(putMonthlyAllocation(request)).resolves.toEqual(newSchedule)
        })

        it('treats a non-array body as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(200, row(4, 25)))

            await expectUnknown(putMonthlyAllocation(request))
        })

        it('treats a malformed row as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(200, [row(4, 25), { month_id: 5 }]))

            await expectUnknown(putMonthlyAllocation(request))
        })

        it('treats a 201 as an unknown outcome (a replace answers 200)', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, newSchedule))

            await expectUnknown(putMonthlyAllocation(request))
        })
    })

    describe('503 Service Unavailable', () => {
        it('maps SERVICE_BUSY to a non-retryable ApiError with the backend message', async () => {
            fetchMock.mockResolvedValue(jsonResponse(503, errorBody('SERVICE_BUSY', 'busy, try again')))

            await expectNonRetryable(putMonthlyAllocation(request), 'SERVICE_BUSY', 'busy, try again')
        })

        it('treats a 503 without the expected body as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(503, {}))

            await expectUnknown(putMonthlyAllocation(request))
        })
    })

    describe('422 Unprocessable Content', () => {
        it.each(['DIFF_PAIRED_ARRAY_LEN', 'INVALID_VALUE', 'INVALID_PERC', 'INVALID_REFERENCE'])(
            'maps %s to a non-retryable ApiError with the backend message',
            async (code) => {
                fetchMock.mockResolvedValue(jsonResponse(422, errorBody(code)))

                await expectNonRetryable(putMonthlyAllocation(request), code, `${code} message`)
            }
        )

        it("maps FastAPI's list-shaped detail to REQUEST_VALIDATION", async () => {
            fetchMock.mockResolvedValue(jsonResponse(422, {
                detail: [{ loc: ['body', 'percs'], msg: 'Field required', type: 'missing' }],
            }))

            await expectNonRetryable(putMonthlyAllocation(request), 'REQUEST_VALIDATION')
        })

        it('treats a 422 code this route never raises as an unknown outcome', async () => {
            // EXCLUSIVITY_VIOLATION belongs to configurations and init-sources
            fetchMock.mockResolvedValue(jsonResponse(422, errorBody('EXCLUSIVITY_VIOLATION')))

            await expectUnknown(putMonthlyAllocation(request))
        })
    })

    describe('409 Conflict', () => {
        it('maps DUPLICATED_ALLOCATION (a repeated month) to a non-retryable ApiError', async () => {
            fetchMock.mockResolvedValue(jsonResponse(409, errorBody('DUPLICATED_ALLOCATION')))

            await expectNonRetryable(putMonthlyAllocation(request), 'DUPLICATED_ALLOCATION', 'DUPLICATED_ALLOCATION message')
        })

        it('treats a 409 without the expected body as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(409, errorBody('DUPLICATED_SOURCE')))

            await expectUnknown(putMonthlyAllocation(request))
        })
    })

    describe('everything else', () => {
        it('treats a network failure as an unknown outcome', async () => {
            fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

            await expectUnknown(putMonthlyAllocation(request))
        })

        it("treats a non-JSON body (FastAPI's plain-text 500) as an unknown outcome", async () => {
            fetchMock.mockResolvedValue(textResponse(500))

            await expectUnknown(putMonthlyAllocation(request))
        })

        it.each([400, 404, 405, 500])('treats an unmapped %i as an unknown outcome', async (status) => {
            fetchMock.mockResolvedValue(jsonResponse(status, errorBody('WHATEVER')))

            await expectUnknown(putMonthlyAllocation(request))
        })

        it('never resolves for a non-200 status', async () => {
            for (const status of [201, 204, 409, 422, 503]) {
                fetchMock.mockResolvedValue(jsonResponse(status, newSchedule))
                await expect(putMonthlyAllocation(request)).rejects.toBeDefined()
            }
        })
    })
})