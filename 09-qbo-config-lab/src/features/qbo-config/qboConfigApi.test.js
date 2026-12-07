// features/qbo-config/qboConfigApi.test.js

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { postQboConfig } from './qboConfigApi.js'
import { ApiError, unknownMutationOutcome } from '../../ApiError.js'
import { baseURL } from '../config.js'

// ---------- helpers ----------

// A minimal stand-in for fetch's Response: only what the adapter reads
const jsonResponse = (status, body) => ({
    status,
    json: async () => body,
})

// A response whose body is not JSON (e.g. FastAPI's plain-text 500)
const textResponse = (status) => ({
    status,
    json: async () => { throw new SyntaxError('Unexpected token I in JSON') },
})

const errorBody = (code, message = `${code} message`) => ({ detail: { code, message } })

// The shape unknownMutationOutcome produces, read from the real helper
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

const request = {
    client_id: 1,
    forecast_year: 2027,
    source_id: 3,
    revision_id: 2,
    perc_change: 2.5,
    current_value: null,
    memo: null,
}

const createdRow = {
    id: 10,
    client_id: 1,
    forecast_year: 2027,
    source_id: 3,
    revision_id: 2,
    perc_change: 2.5,
    current_value: null,
    memo: null,
    modified_by: 'zhe',
    modified_at: '2026-12-06T16:00:00',
}

// ---------- tests ----------

describe('postQboConfig', () => {
    let fetchMock

    beforeEach(() => {
        fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    describe('request', () => {
        it('POSTs JSON to the configurations endpoint with every field', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, createdRow))

            await postQboConfig(request)

            expect(fetchMock).toHaveBeenCalledTimes(1)
            const [url, options] = fetchMock.mock.calls[0]
            expect(url).toBe(`${baseURL}/forecast/inputs/qbo/configurations`)
            expect(options.method).toBe('POST')
            expect(options.headers['Content-Type']).toBe('application/json')
            expect(JSON.parse(options.body)).toEqual(request)
        })

        it('keeps null mode fields in the body rather than dropping them', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, { ...createdRow, perc_change: null, current_value: 0 }))

            await postQboConfig({ ...request, perc_change: null, current_value: 0 })

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(body).toHaveProperty('perc_change', null)
            expect(body).toHaveProperty('current_value', 0)   // fixed $0 must survive serialization
        })

        it('never sends modified_by', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, createdRow))

            await postQboConfig(request)

            const body = JSON.parse(fetchMock.mock.calls[0][1].body)
            expect(body).not.toHaveProperty('modified_by')
        })
    })

    describe('201 Created', () => {
        it('returns the created row', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, createdRow))

            await expect(postQboConfig(request)).resolves.toEqual(createdRow)
        })

        it('treats a malformed 201 body as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(201, { unexpected: true }))

            await expectUnknown(postQboConfig(request))
        })
    })

    describe('503 Service Unavailable', () => {
        it('maps SERVICE_BUSY to a non-retryable ApiError with the backend message', async () => {
            fetchMock.mockResolvedValue(jsonResponse(503, errorBody('SERVICE_BUSY', 'busy, try again')))

            await expectNonRetryable(postQboConfig(request), 'SERVICE_BUSY', 'busy, try again')
        })

        it('treats a 503 without the expected body as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(503, { detail: 'proxy down' }))

            await expectUnknown(postQboConfig(request))
        })
    })

    describe('422 Unprocessable Content', () => {
        it.each(['INVALID_REFERENCE', 'EXCLUSIVITY_VIOLATION', 'INVALID_PERC'])(
            'maps %s to a non-retryable ApiError with the backend message',
            async (code) => {
                fetchMock.mockResolvedValue(jsonResponse(422, errorBody(code)))

                await expectNonRetryable(postQboConfig(request), code, `${code} message`)
            }
        )

        it("maps FastAPI's list-shaped detail to REQUEST_VALIDATION", async () => {
            fetchMock.mockResolvedValue(jsonResponse(422, {
                detail: [{ loc: ['body', 'source_id'], msg: 'Field required', type: 'missing' }],
            }))

            await expectNonRetryable(postQboConfig(request), 'REQUEST_VALIDATION')
        })

        it('treats an unrecognized 422 code as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(422, errorBody('SOMETHING_NEW')))

            await expectUnknown(postQboConfig(request))
        })

        it('treats a dict detail missing its message as an unknown outcome', async () => {
            fetchMock.mockResolvedValue(jsonResponse(422, { detail: { code: 'INVALID_PERC' } }))

            await expectUnknown(postQboConfig(request))
        })
    })

    describe('everything else', () => {
        it('treats a network failure as an unknown outcome', async () => {
            fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

            await expectUnknown(postQboConfig(request))
        })

        it("treats a non-JSON body (FastAPI's plain-text 500) as an unknown outcome", async () => {
            fetchMock.mockResolvedValue(textResponse(500))

            await expectUnknown(postQboConfig(request))
        })

        it.each([400, 404, 409, 500])('treats an unmapped %i as an unknown outcome', async (status) => {
            fetchMock.mockResolvedValue(jsonResponse(status, errorBody('WHATEVER')))

            await expectUnknown(postQboConfig(request))
        })

        it('never resolves for a non-201 status', async () => {
            // the invariant behind every branch: only a validated 201 may resolve
            for (const status of [200, 204, 422, 503]) {
                fetchMock.mockResolvedValue(jsonResponse(status, createdRow))
                await expect(postQboConfig(request)).rejects.toBeDefined()
            }
        })
    })
})