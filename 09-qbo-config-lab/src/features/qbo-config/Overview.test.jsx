// @vitest-environment jsdom
// features/qbo-config/Overview.test.jsx
//
// Interaction tests for the QBO configuration page.
// Each test enforces one guarantee from the frontend behavior contract.
//
// Dev dependencies:
//   npm i -D jsdom @testing-library/react @testing-library/dom @testing-library/user-event

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import Overview from './Overview.jsx'
import { ApiError } from '../../ApiError.js'

// ---------------------------------------------------------------------------
// 1. Replace every API module with controllable fakes.
//    vi.mock is hoisted above the imports, so Overview receives these fakes.
// ---------------------------------------------------------------------------
vi.mock('./qboConfigApi.js', () => ({
    postBatchInit: vi.fn(),
    getQboConfig: vi.fn(),
    postQboConfig: vi.fn(),
}))
vi.mock('../qbo-actual/qboActualApi.js', () => ({
    getQboActual: vi.fn(),
    postQboActual: vi.fn(),
}))
vi.mock('../clients/clientApi.js', () => ({ getClients: vi.fn() }))
vi.mock('../revisions/revisionsApi.js', () => ({ getRevisions: vi.fn() }))
vi.mock('../forecast-years/forecastYearsApi.js', () => ({ getForecastYears: vi.fn() }))
vi.mock('../cash-flow-categories/cashFlowCatApi.js', () => ({ getCFCategory: vi.fn() }))
vi.mock('../sources/sourcesApi.js', () => ({ getSources: vi.fn() }))

import { getQboConfig, postQboConfig } from './qboConfigApi.js'
import { getQboActual, postQboActual } from '../qbo-actual/qboActualApi.js'
import { getClients } from '../clients/clientApi.js'
import { getRevisions } from '../revisions/revisionsApi.js'
import { getForecastYears } from '../forecast-years/forecastYearsApi.js'
import { getCFCategory } from '../cash-flow-categories/cashFlowCatApi.js'
import { getSources } from '../sources/sourcesApi.js'

// ---------------------------------------------------------------------------
// 2. jsdom has no <dialog> behaviour. Give it the minimum the app relies on:
//    showModal() opens, close() closes and fires the 'close' event.
// ---------------------------------------------------------------------------
beforeAll(() => {
    const proto = HTMLDialogElement.prototype
    if (!Object.getOwnPropertyDescriptor(proto, 'open')) {
        Object.defineProperty(proto, 'open', {
            get() { return this.hasAttribute('open') },
            configurable: true,
        })
    }
    proto.showModal = function () { this.setAttribute('open', '') }
    proto.close = function () {
        if (!this.hasAttribute('open')) return
        this.removeAttribute('open')
        this.dispatchEvent(new Event('close'))
    }
})

// ---------------------------------------------------------------------------
// 3. Helpers
// ---------------------------------------------------------------------------

// A promise the test resolves or rejects by hand: this is how timing is controlled
function deferred() {
    let resolve, reject
    const promise = new Promise((res, rej) => { resolve = res; reject = rej })
    return { promise, resolve, reject }
}

function renderPage(url = '/qbo?client=1&year=2026&revision=1') {
    return render(
        <MemoryRouter initialEntries={[url]}>
            <Overview />
        </MemoryRouter>
    )
}

// The value input inside whichever edit dialog is open
const valueInput = () => document.querySelector('dialog[open] input.input')

// Click a value field (prior actual or projection) by its label text
async function openField(user, labelText) {
    const label = await screen.findByText(labelText)
    await user.click(label.closest('button'))
}

// ---------------------------------------------------------------------------
// 4. Fixtures: the raw API shapes
// ---------------------------------------------------------------------------
const catalogs = {
    clients: [{ id: 1, name: 'Farm A' }, { id: 2, name: 'Farm B' }],
    revisions: [
        { id: 1, revision_order: 1, name: 'Pre-seeding' },
        { id: 2, revision_order: 2, name: 'Post-seeding' },
    ],
    forecast_years: [{ forecast_year: 2026 }, { forecast_year: 2027 }],
    sources: [
        { id: 3, name: 'Utilities', cash_flow_category_id: 10, config_source_id: 1 },
        { id: 4, name: 'Insurance', cash_flow_category_id: 10, config_source_id: 1 },
    ],
    categories: [{ id: 10, name: 'Operating Expenses' }],
}

const actualRow = (client_id, source_id) => ({
    id: 100 + source_id, client_id, fiscal_year: 2025, source_id,
    value: 48000, memo: null, modified_by: 'zhe', modified_at: '2026-12-01T10:00:00',
})
const configRow = (client_id, source_id) => ({
    id: 200 + source_id, client_id, forecast_year: 2026, source_id, revision_id: 1,
    perc_change: 2.5, current_value: null, memo: null, modified_by: 'zhe', modified_at: '2026-12-01T10:00:00',
})

// Farm A has Utilities, Farm B has Insurance: lets a test tell whose data is on screen
const pageData = {
    1: { actuals: [actualRow(1, 3)], configs: [configRow(1, 3)] },
    2: { actuals: [actualRow(2, 4)], configs: [configRow(2, 4)] },
}

function mockCatalogs() {
    getClients.mockResolvedValue(catalogs.clients)
    getRevisions.mockResolvedValue(catalogs.revisions)
    getForecastYears.mockResolvedValue(catalogs.forecast_years)
    getSources.mockResolvedValue(catalogs.sources)
    getCFCategory.mockResolvedValue(catalogs.categories)
}

function mockPageData() {
    getQboActual.mockImplementation(async (client_id) => pageData[client_id].actuals)
    getQboConfig.mockImplementation(async (client_id) => pageData[client_id].configs)
}

beforeEach(() => {
    vi.clearAllMocks()
    mockCatalogs()
    mockPageData()
})

afterEach(() => {
    cleanup()
})

// ===========================================================================
// Tests
// ===========================================================================

describe('Startup', () => {
    it('does not request page data until the catalogs have loaded', async () => {
        // Hold every catalog request open behind one gate
        const gate = deferred()
        getClients.mockReturnValue(gate.promise.then(() => catalogs.clients))
        getRevisions.mockReturnValue(gate.promise.then(() => catalogs.revisions))
        getForecastYears.mockReturnValue(gate.promise.then(() => catalogs.forecast_years))
        getSources.mockReturnValue(gate.promise.then(() => catalogs.sources))
        getCFCategory.mockReturnValue(gate.promise.then(() => catalogs.categories))

        renderPage()
        await act(async ()=>{})     // let mount effects run before asserting "not yet"

        // Catalogs are in flight: page data must not have been requested yet
        expect(getQboConfig).not.toHaveBeenCalled()
        expect(getQboActual).not.toHaveBeenCalled()

        await act(async () => { gate.resolve() })

        // Only now does page data load, exactly once, for the URL's context
        expect(await screen.findByText('Utilities')).toBeTruthy()   // wait until the page has settled
        await waitFor(() => expect(getQboConfig).toHaveBeenCalledTimes(1))  // then: exactly one load, no extra request
        expect(getQboConfig).toHaveBeenCalledWith(1, 2026)
        expect(getQboActual).toHaveBeenCalledWith(1, 2026)
        
    })

    it('re-initialize after a failed catalog load reloads the catalogs, not page data', async () => {
        getClients
            .mockRejectedValueOnce(new Error('backend down'))
            .mockResolvedValue(catalogs.clients)
        const user = userEvent.setup()

        renderPage()
        // console.log('config calls at mount: ', getQboConfig.mock.calls)

        expect(await screen.findByText('QBO Configuration System Failed to Initialize')).toBeTruthy()
        expect(getQboConfig).not.toHaveBeenCalled()   // no competing page-data error can exist

        await user.click(screen.getByRole('button', { name: 're-initialize' }))

        await waitFor(() => expect(getClients).toHaveBeenCalledTimes(2))
        expect(await screen.findByText('Utilities')).toBeTruthy()   // page rendered and loaded
    })
})

describe('Stale responses', () => {
    it('ignores a slow response for a client the user has already left', async () => {
        // Farm A's page data is held open; Farm B's resolves immediately
        const farmA = deferred()
        getQboActual.mockImplementation((client_id) =>
            client_id === 1 ? farmA.promise.then(() => pageData[1].actuals) : Promise.resolve(pageData[2].actuals))
        getQboConfig.mockImplementation((client_id) =>
            client_id === 1 ? farmA.promise.then(() => pageData[1].configs) : Promise.resolve(pageData[2].configs))
        const user = userEvent.setup()

        renderPage()
        await waitFor(() => expect(getQboConfig).toHaveBeenCalledWith(1, 2026))

        // Switch to Farm B while Farm A is still loading
        await user.selectOptions(screen.getByLabelText('Client'), '2')
        expect(await screen.findByText('Insurance')).toBeTruthy()

        // Farm A's response finally arrives: it must be ignored
        await act(async () => { farmA.resolve() })

        expect(screen.queryByText('Utilities')).toBeNull()
        expect(screen.getByText('Insurance')).toBeTruthy()
    })
})

describe('Writing a projection', () => {
    it('a double-click on Save sends exactly one request', async () => {
        const pending = deferred()
        postQboConfig.mockReturnValue(pending.promise)
        const user = userEvent.setup()

        renderPage()
        await openField(user, 'Projection · 2026')
        await user.click(screen.getByRole('button', { name: 'Derived' }))
        await user.type(valueInput(), '3')

        const save = screen.getByRole('button', { name: 'Save' })
        await user.click(save)
        await user.click(save)

        expect(postQboConfig).toHaveBeenCalledTimes(1)
        expect(postQboConfig).toHaveBeenCalledWith({
            client_id: 1,
            forecast_year: 2026,
            source_id: 3,
            revision_id: 1,
            perc_change: 3,
            current_value: null,
            memo: null,
        })

        await act(async () => { pending.resolve(configRow(1, 3)) })
    })

    it('after "change succeeded, refresh failed", the edit dialog closes so Save cannot run twice', async () => {
        postQboConfig.mockResolvedValue({ ...configRow(1, 3), id: 999, perc_change: 3 })
        getQboConfig
            .mockResolvedValueOnce(pageData[1].configs)       // initial load
            .mockRejectedValueOnce(new Error('network'))      // refresh after the write fails
            .mockResolvedValue(pageData[1].configs)           // recovery refresh succeeds
        const user = userEvent.setup()

        renderPage()
        await openField(user, 'Projection · 2026')
        await user.click(screen.getByRole('button', { name: 'Derived' }))
        await user.type(valueInput(), '3')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Change Succeeded, Refresh Failed')).toBeTruthy()

        await user.click(screen.getByRole('button', { name: 'Refresh QBO Config Data' }))

        // The dialog is gone, the data reloaded, and the write happened once
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull())
        expect(await screen.findByText('Utilities')).toBeTruthy()
        expect(postQboConfig).toHaveBeenCalledTimes(1)
    })

    it('a rejected write returns to the dialog with the draft intact', async () => {
        postQboConfig.mockRejectedValue(
            new ApiError('non-retryable', 'INVALID_PERC', 'The percentage input cannot be negative.')
        )
        const user = userEvent.setup()

        renderPage()
        await openField(user, 'Projection · 2026')
        await user.click(screen.getByRole('button', { name: 'Derived' }))
        await user.type(valueInput(), '3')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Request Rejected')).toBeTruthy()
        expect(screen.getByText('The percentage input cannot be negative.')).toBeTruthy()

        await user.click(screen.getByRole('button', { name: 'Close' }))

        expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()   // dialog still open
        expect(valueInput().value).toBe('3')                               // draft kept
    })

    it('a fixed $0 is sent as current_value 0, not dropped or treated as empty', async () => {
        postQboConfig.mockResolvedValue({ ...configRow(1, 3), id: 999, perc_change: null, current_value: 0 })
        const user = userEvent.setup()

        renderPage()
        await openField(user, 'Projection · 2026')
        await user.click(screen.getByRole('button', { name: 'New' }))
        await user.type(valueInput(), '0')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(postQboConfig).toHaveBeenCalledTimes(1))
        expect(postQboConfig).toHaveBeenCalledWith(expect.objectContaining({
            perc_change: null,
            current_value: 0,
        }))
    })
})

describe('Writing an actual', () => {
    it('an empty value shows a validation error and sends nothing', async () => {
        const user = userEvent.setup()

        renderPage()
        await openField(user, 'Prior actual · 2025')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Invalid Value')).toBeTruthy()
        expect(postQboActual).not.toHaveBeenCalled()
    })

    it('sends the forecast year to the adapter, which owns the fiscal-year conversion', async () => {
        postQboActual.mockResolvedValue(actualRow(1, 3))
        const user = userEvent.setup()

        renderPage()
        await openField(user, 'Prior actual · 2025')
        await user.type(valueInput(), '-1200')     // a refund: negative actuals are valid
        await user.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(postQboActual).toHaveBeenCalledTimes(1))
        expect(postQboActual).toHaveBeenCalledWith({
            client_id: 1,
            forecast_year: 2026,     // not 2025: the conversion lives in exactly one place
            source_id: 3,
            value: -1200,
            memo: null,
        })
    })
})