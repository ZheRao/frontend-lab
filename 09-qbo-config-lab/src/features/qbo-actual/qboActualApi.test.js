// features/qbo-actual/qboActualApi.test.js

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { postQboActual } from './qboActualApi.js'
import { ApiError, unknownMutationOutcome } from '../../ApiError'
import { baseURL } from '../config'

// ---------- helpers ----------

const jsonResponse = (status, body) => ({
    status,
    json: async () => body,
})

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

// The caller passes the page's forecast year; the adapter converts it
const request = {
    client_id: 1,
    forecast_year: 2027,
    source_id: 3,
    value: 48000,
    memo: 'from 2026 books',
}

const createdRow = {
    id: 7,
    client_id: 1,
    fiscal_year: 2026,
    source_id: 3,
    value: 48000,
    memo: 'from 2026 books',
    modified_by: 'zhe',
    modified_at: '2026-12-06T16:00:00',
}

// ---------- tests ----------

describe('postQboActual', () => {
    let fetchMock

    beforeEach(() => {
        fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    describe('request', () => {
        it('POSTs JSON to the actuals endpoint', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, createdRow))

            await postQboActual(request)

            expect(fetchMock).toHaveBeenCalledTimes(1)
            const [url, options] = fetchMock.mock.calls[0]
            expect(url).toBe(`${baseURL}/actuals/qbo`)
            expect(options.method).toBe('POST')
            expect(options.headers['Content-Type']).toBe('application/json')
        })

        it('sends fiscal_year = forecast_year − 1 (forecast 2027 → fiscal 2026)', async () => {
            // the trap from the handoff: sending the forecast year writes the actual
            // into the wrong year, and the next reload silently shows $0
            fetchMock.mockResolvedValue(jsonResponse(201, createdRow))

            await postQboActual(request)

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(body.fiscal_year).toBe(2026)
            expect(body).not.toHaveProperty('forecast_year')
        })

        it('sends exactly the fields the backend expects', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, createdRow))

            await postQboActual(request)

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(body).toEqual({
                client_id: 1,
                fiscal_year: 2026,
                source_id: 3,
                value: 48000,
                memo: 'from 2026 books',
            })
        })

        it('passes negative values through unchanged (a refund is a valid actual)', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, { ...createdRow, value: -1200 }))

            await postQboActual({ ...request, value: -1200 })

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(body.value).toBe(-1200)
        })

        it('keeps a zero value in the body', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, { ...createdRow, value: 0 }))

            await postQboActual({ ...request, value: 0 })

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(body).toHaveProperty('value', 0)
        })
    })

    describe('201 Created', () => {
        it('returns the created row', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, createdRow))

            await expect(postQboActual(request)).resolves.toEqual(createdRow)
        })

        it('treats a malformed 201 body as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, [createdRow]))

            await expectUnknown(postQboActual(request))
        })
    })

    describe('503 Service Unavailable', () => {
        it('maps SERVICE_BUSY to a non-retryable ApiError with the backend message', async () => {
            fetchMock.mockResolvedValue(jsonResponse(503, errorBody('SERVICE_BUSY', 'busy, try again')))

            await expectNonRetryable(postQboActual(request), 'SERVICE_BUSY', 'busy, try again')
        })

        it('treats a 503 without the expected body as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(503, {}))

            await expectUnknown(postQboActual(request))
        })
    })

    describe('422 Unprocessable Content', () => {
        it('maps INVALID_REFERENCE to a non-retryable ApiError with the backend message', async () => {
            fetchMock.mockResolvedValue(jsonResponse(422, errorBody('INVALID_REFERENCE')))

            await expectNonRetryable(postQboActual(request), 'INVALID_REFERENCE', 'INVALID_REFERENCE message')
        })

        it("maps FastAPI's list-shaped detail to REQUEST_VALIDATION", async () => {
            fetchMock.mockResolvedValue(jsonResponse(422, {
                detail: [{ loc: ['body', 'value'], msg: 'Input should be a valid number', type: 'float_parsing' }],
            }))

            await expectNonRetryable(postQboActual(request), 'REQUEST_VALIDATION')
        })

        it('treats a 422 code this route never raises as an unknown outcome', async () => {
            // INVALID_PERC is a configurations code; the actuals route cannot produce it
            fetchMock.mockResolvedValue(jsonResponse(422, errorBody('INVALID_PERC')))

            await expectUnknown(postQboActual(request))
        })
    })

    describe('everything else', () => {
        it('treats a network failure as an unknown outcome', async () => {
            fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

            await expectUnknown(postQboActual(request))
        })

        it("treats a non-JSON body (FastAPI's plain-text 500) as an unknown outcome", async () => {
            fetchMock.mockResolvedValue(textResponse(500))

            await expectUnknown(postQboActual(request))
        })

        it.each([400, 404, 409, 500])('treats an unmapped %i as an unknown outcome', async (status) => {
            fetchMock.mockResolvedValue(jsonResponse(status, errorBody('WHATEVER')))

            await expectUnknown(postQboActual(request))
        })

        it('never resolves for a non-201 status', async () => {
            for (const status of [200, 204, 422, 503]) {
                fetchMock.mockResolvedValue(jsonResponse(status, createdRow))
                await expect(postQboActual(request)).rejects.toBeDefined()
            }
        })
    })
})