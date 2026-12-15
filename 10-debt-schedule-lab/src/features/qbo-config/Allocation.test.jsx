// @vitest-environment jsdom
// features/qbo-config/Allocation.test.jsx
//
// Interaction tests for the monthly allocation view and edit dialogs.
// Each test enforces one row of the allocation decision matrix / test list.

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act, cleanup, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import Overview from './Overview.jsx'
import { ApiError } from '../../ApiError.js'

// ---------------------------------------------------------------------------
// API fakes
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
vi.mock('../monthly-allocation/monthAllocationApi.js', () => ({
    getMonthlyAllocation: vi.fn(),
    putMonthlyAllocation: vi.fn(),
}))
vi.mock('../clients/clientApi.js', () => ({ getClients: vi.fn() }))
vi.mock('../revisions/revisionsApi.js', () => ({ getRevisions: vi.fn() }))
vi.mock('../forecast-years/forecastYearsApi.js', () => ({ getForecastYears: vi.fn() }))
vi.mock('../cash-flow-categories/cashFlowCatApi.js', () => ({ getCFCategory: vi.fn() }))
vi.mock('../sources/sourcesApi.js', () => ({ getSources: vi.fn() }))

import { getQboConfig } from './qboConfigApi.js'
import { getQboActual } from '../qbo-actual/qboActualApi.js'
import { getMonthlyAllocation, putMonthlyAllocation } from '../monthly-allocation/monthAllocationApi.js'
import { getClients } from '../clients/clientApi.js'
import { getRevisions } from '../revisions/revisionsApi.js'
import { getForecastYears } from '../forecast-years/forecastYearsApi.js'
import { getCFCategory } from '../cash-flow-categories/cashFlowCatApi.js'
import { getSources } from '../sources/sourcesApi.js'

// ---------------------------------------------------------------------------
// <dialog> stub (jsdom has no showModal/close)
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
// Helpers
// ---------------------------------------------------------------------------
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

// Click the Allocation button inside one source's tile
async function clickAllocation(user, sourceName = 'Utilities') {
    const name = await screen.findByText(sourceName)
    const tile = name.closest('.qbo-source')
    await user.click(within(tile).getByRole('button', { name: /allocation/i }))
}

// Open the view dialog and wait for it
async function openView(user, sourceName) {
    await clickAllocation(user, sourceName)
    await screen.findByText('Monthly allocation')
}

// Open the view dialog, then switch to edit
async function openEdit(user, sourceName) {
    await openView(user, sourceName)
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    await screen.findByText('Edit monthly allocation')
}

const isPressed = (name) => screen.getByRole('button', { name }).getAttribute('aria-pressed') === 'true'
const monthInput = (month) => screen.getByLabelText(new RegExp(`^${month}\\b`))
const errorDialogOpen = () => document.querySelector('dialog.dialog--error[open]') !== null

// ---------------------------------------------------------------------------
// Fixtures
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
const pageData = {
    1: { actuals: [actualRow(1, 3)], configs: [configRow(1, 3)] },
    2: { actuals: [actualRow(2, 4)], configs: [configRow(2, 4)] },
}

// month → perc pairs become allocation rows for Utilities, Farm A, 2026
const schedule = (pairs) => pairs.map(([month_id, perc]) => ({
    client_id: 1, forecast_year: 2026, source_id: 3, month_id, perc,
    modified_by: 'zhe', modified_at: '2026-12-01T10:00:00',
}))

const SCHEDULES = {
    even: schedule(Array.from({ length: 12 }, (_, i) => [i + 1, 100 / 12])),
    spread: schedule([[4, 25], [5, 25], [6, 25], [7, 25]]),
    manual: schedule([[3, 5], [4, 10], [5, 25], [6, 20], [7, 10], [8, 5], [9, 15], [10, 10]]),
    under: schedule([[1, 20], [2, 20], [3, 20]]),      // equal values, but only 60%
    empty: [],
}

beforeEach(() => {
    vi.clearAllMocks()
    getClients.mockResolvedValue(catalogs.clients)
    getRevisions.mockResolvedValue(catalogs.revisions)
    getForecastYears.mockResolvedValue(catalogs.forecast_years)
    getSources.mockResolvedValue(catalogs.sources)
    getCFCategory.mockResolvedValue(catalogs.categories)
    getQboActual.mockImplementation(async (client_id) => pageData[client_id].actuals)
    getQboConfig.mockImplementation(async (client_id) => pageData[client_id].configs)
    getMonthlyAllocation.mockResolvedValue(SCHEDULES.even)
    putMonthlyAllocation.mockImplementation(async ({ month_ids, percs }) =>
        schedule(month_ids.map((m, i) => [m, percs[i]])))
})

afterEach(() => {
    cleanup()
})

// ===========================================================================
// Opening and loading
// ===========================================================================
describe('Opening the view dialog', () => {
    it('sends one GET for the client, year and source', async () => {
        const user = userEvent.setup()
        renderPage()

        await openView(user)

        expect(getMonthlyAllocation).toHaveBeenCalledTimes(1)
        expect(getMonthlyAllocation).toHaveBeenCalledWith(1, 2026, 3)
    })

    it.each([
        ['even', 'Even distribution'],
        ['spread', 'Selected months'],
        ['manual', 'Manual distribution'],
        ['under', 'Manual distribution'],    // 60% is not a valid spread: shown as stored
        ['empty', 'No allocation set for this source.'],
    ])('shows a %s schedule in its own layout', async (kind, heading) => {
        getMonthlyAllocation.mockResolvedValue(SCHEDULES[kind])
        const user = userEvent.setup()
        renderPage()

        await openView(user)

        expect(screen.getByText(heading)).toBeTruthy()
    })

    it('lists the selected months of a spread schedule', async () => {
        getMonthlyAllocation.mockResolvedValue(SCHEDULES.spread)
        const user = userEvent.setup()
        renderPage()

        await openView(user)

        const dialog = screen.getByText('Selected months').closest('dialog')
        for (const month of ['Apr', 'May', 'Jun', 'Jul']) {
            expect(within(dialog).getByText(month)).toBeTruthy()
        }
        expect(within(dialog).queryByText('Jan')).toBeNull()
    })

    it('a failed GET shows an error and does not open the view dialog', async () => {
        getMonthlyAllocation.mockRejectedValue(new ApiError('refresh', 'REFRESH_ERROR', 'could not load'))
        const user = userEvent.setup()
        renderPage()

        await clickAllocation(user)

        await waitFor(() => expect(errorDialogOpen()).toBe(true))
        expect(screen.queryByText('Monthly allocation')).toBeNull()
    })

    it('a response that arrives after the user changed client is discarded', async () => {
        const slow = deferred()
        getMonthlyAllocation.mockReturnValue(slow.promise)
        const user = userEvent.setup()
        renderPage()

        await clickAllocation(user)
        await waitFor(() => expect(getMonthlyAllocation).toHaveBeenCalledTimes(1))

        // Leave Farm A while its schedule is still loading
        await user.selectOptions(screen.getByLabelText('Client'), '2')
        expect(await screen.findByText('Insurance')).toBeTruthy()

        await act(async () => { slow.resolve(SCHEDULES.manual) })

        expect(screen.queryByText('Monthly allocation')).toBeNull()
    })

    it('opening the same source again sends a new GET (no cache)', async () => {
        const user = userEvent.setup()
        renderPage()

        await openView(user)
        await user.click(screen.getByRole('button', { name: 'Close' }))
        await waitFor(() => expect(screen.queryByText('Monthly allocation')).toBeNull())
        await openView(user)

        expect(getMonthlyAllocation).toHaveBeenCalledTimes(2)
    })
})

// ===========================================================================
// View → Edit → Cancel
// ===========================================================================
describe('Moving between view and edit', () => {
    it('Edit reuses the loaded schedule without a second GET', async () => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)

        expect(getMonthlyAllocation).toHaveBeenCalledTimes(1)
    })

    it('Cancel returns to the view dialog', async () => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Cancel' }))

        expect(await screen.findByText('Monthly allocation')).toBeTruthy()
        expect(screen.queryByText('Edit monthly allocation')).toBeNull()
        expect(putMonthlyAllocation).not.toHaveBeenCalled()
    })

    it('Edit is not offered in revision 2', async () => {
        const user = userEvent.setup()
        renderPage('/qbo?client=1&year=2026&revision=2')

        await openView(user)

        expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
    })
})

// ===========================================================================
// Opening tab (the classifier)
// ===========================================================================
describe('The edit dialog opens on the stored mode', () => {
    it.each([
        ['even', 'Even'],
        ['spread', 'Spread'],
        ['manual', 'Manual'],
        ['under', 'Manual'],     // 3 × 20 must not open on Spread
    ])('a %s schedule opens on %s', async (kind, mode) => {
        getMonthlyAllocation.mockResolvedValue(SCHEDULES[kind])
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)

        expect(isPressed(mode)).toBe(true)
    })

    it('a spread schedule opens with its months toggled on', async () => {
        getMonthlyAllocation.mockResolvedValue(SCHEDULES.spread)
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)

        for (const month of ['Apr', 'May', 'Jun', 'Jul']) expect(isPressed(month)).toBe(true)
        for (const month of ['Jan', 'Mar', 'Aug', 'Dec']) expect(isPressed(month)).toBe(false)
    })

    it('saving a 3 × 20 schedule unchanged writes 20/20/20, not 100/3 each', async () => {
        getMonthlyAllocation.mockResolvedValue(SCHEDULES.under)
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        await waitFor(() => expect(putMonthlyAllocation).toHaveBeenCalledTimes(1))
        expect(putMonthlyAllocation).toHaveBeenCalledWith(expect.objectContaining({
            month_ids: [1, 2, 3],
            percs: [20, 20, 20],
        }))
    })
})

// ===========================================================================
// What each mode sends
// ===========================================================================
describe('Saving', () => {
    it('Even sends all 12 months at full precision', async () => {
        getMonthlyAllocation.mockResolvedValue(SCHEDULES.spread)
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Even' }))
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        await waitFor(() => expect(putMonthlyAllocation).toHaveBeenCalledTimes(1))
        expect(putMonthlyAllocation).toHaveBeenCalledWith({
            client_id: 1,
            forecast_year: 2026,
            source_id: 3,
            month_ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
            percs: Array(12).fill(100 / 12),
        })
    })

    it('Spread sends only the selected months, each 100 / k', async () => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)                          // stored: even
        await user.click(screen.getByRole('button', { name: 'Spread' }))
        for (const month of ['Apr', 'May', 'Jun', 'Jul']) {
            await user.click(screen.getByRole('button', { name: month }))
        }
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        await waitFor(() => expect(putMonthlyAllocation).toHaveBeenCalledTimes(1))
        expect(putMonthlyAllocation).toHaveBeenCalledWith(expect.objectContaining({
            month_ids: [4, 5, 6, 7],
            percs: [25, 25, 25, 25],
        }))
    })

    it('Spread over three months sends 100 / 3, not 33.33', async () => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Spread' }))
        for (const month of ['Jan', 'Feb', 'Mar']) {
            await user.click(screen.getByRole('button', { name: month }))
        }
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        await waitFor(() => expect(putMonthlyAllocation).toHaveBeenCalledTimes(1))
        const { percs } = putMonthlyAllocation.mock.calls[0][0]
        expect(percs).toEqual([100 / 3, 100 / 3, 100 / 3])
    })

    it('Manual sends only non-zero months: blank and 0 are omitted', async () => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Manual' }))
        await user.type(monthInput('Mar'), '5')
        await user.type(monthInput('Apr'), '0')
        await user.type(monthInput('May'), '95')
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        await waitFor(() => expect(putMonthlyAllocation).toHaveBeenCalledTimes(1))
        expect(putMonthlyAllocation).toHaveBeenCalledWith(expect.objectContaining({
            month_ids: [3, 5],
            percs: [5, 95],
        }))
    })

    it('each tab keeps its own draft when the user switches away and back', async () => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Manual' }))
        await user.type(monthInput('Mar'), '40')
        await user.click(screen.getByRole('button', { name: 'Spread' }))
        await user.click(screen.getByRole('button', { name: 'Manual' }))

        expect(monthInput('Mar').value).toBe('40')
    })

    it.each(['Even', 'Spread', 'Manual'])('the replace-on-save warning is shown in %s mode', async (mode) => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: mode }))

        expect(screen.getByText(/replaces this source's entire monthly schedule/i)).toBeTruthy()
    })
})

// ===========================================================================
// Manual validation and the running total
// ===========================================================================
describe('Manual validation', () => {
    it('an all-blank manual schedule is blocked and sends nothing', async () => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)                          // stored: even → Manual starts blank
        await user.click(screen.getByRole('button', { name: 'Manual' }))
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        expect(await screen.findByText('Invalid Allocation')).toBeTruthy()
        expect(putMonthlyAllocation).not.toHaveBeenCalled()
    })

    it('Spread with no months selected is blocked and sends nothing', async () => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Spread' }))
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        expect(await screen.findByText('Invalid Allocation')).toBeTruthy()
        expect(putMonthlyAllocation).not.toHaveBeenCalled()
    })

    it.each(['150', '-5', 'abc'])('a month value of %s is blocked and sends nothing', async (value) => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Manual' }))
        await user.type(monthInput('Jan'), value)
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        expect(await screen.findByText('Invalid Allocation')).toBeTruthy()
        expect(putMonthlyAllocation).not.toHaveBeenCalled()
    })

    it('the running total reports under, complete and over as the user types', async () => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Manual' }))

        await user.type(monthInput('Jan'), '60')
        expect(screen.getByText('Under-allocated')).toBeTruthy()

        await user.type(monthInput('Feb'), '40')
        expect(screen.getByText('Fully allocated')).toBeTruthy()

        await user.type(monthInput('Mar'), '10')
        expect(screen.getByText('Over-allocated')).toBeTruthy()
    })

    it('a 60% schedule can still be saved: the total informs, it does not block', async () => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Manual' }))
        await user.type(monthInput('Jan'), '60')
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        await waitFor(() => expect(putMonthlyAllocation).toHaveBeenCalledTimes(1))
        expect(putMonthlyAllocation).toHaveBeenCalledWith(expect.objectContaining({
            month_ids: [1],
            percs: [60],
        }))
    })
})

// ===========================================================================
// After the request
// ===========================================================================
describe('After saving', () => {
    it('success closes both dialogs and refreshes the page data', async () => {
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        const loadsBefore = getQboConfig.mock.calls.length
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        await waitFor(() => expect(screen.queryByText('Edit monthly allocation')).toBeNull())
        expect(screen.queryByText('Monthly allocation')).toBeNull()
        expect(getQboConfig.mock.calls.length).toBeGreaterThan(loadsBefore)
    })

    it('reopening after a save fetches and shows the new schedule', async () => {
        getMonthlyAllocation
            .mockResolvedValueOnce(SCHEDULES.even)       // before the save
            .mockResolvedValueOnce(SCHEDULES.spread)     // after the save
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Spread' }))
        for (const month of ['Apr', 'May', 'Jun', 'Jul']) {
            await user.click(screen.getByRole('button', { name: month }))
        }
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))
        await waitFor(() => expect(screen.queryByText('Edit monthly allocation')).toBeNull())

        // the success dialog keps the system busy until its timer ends
        await waitFor(
            () => expect(document.querySelector('dialog.dialog--success[open]')).toBeNull(),
            { timeout: 2000 }
        )

        await openView(user)

        expect(getMonthlyAllocation).toHaveBeenCalledTimes(2)
        expect(screen.getByText('Selected months')).toBeTruthy()
    })

    it('a double-click on Save sends exactly one PUT', async () => {
        const pending = deferred()
        putMonthlyAllocation.mockReturnValue(pending.promise)
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        const save = screen.getByRole('button', { name: 'Save allocation' })
        await user.click(save)
        await user.click(save)

        expect(putMonthlyAllocation).toHaveBeenCalledTimes(1)

        await act(async () => { pending.resolve(SCHEDULES.even) })
    })

    it('a rejected PUT returns to the edit dialog with the draft intact', async () => {
        putMonthlyAllocation.mockRejectedValue(
            new ApiError('non-retryable', 'INVALID_PERC', 'Each percentage must be between 0 and 100.')
        )
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Manual' }))
        await user.type(monthInput('Mar'), '40')
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        expect(await screen.findByText('Request Rejected')).toBeTruthy()
        await user.click(screen.getByRole('button', { name: 'Close' }))

        expect(screen.getByText('Edit monthly allocation')).toBeTruthy()
        expect(isPressed('Manual')).toBe(true)
        expect(monthInput('Mar').value).toBe('40')
    })

    it('"saved, but refresh failed" closes the dialogs so Save cannot run twice', async () => {
        getQboConfig
            .mockResolvedValueOnce(pageData[1].configs)       // initial load
            .mockRejectedValueOnce(new Error('network'))      // refresh after the PUT
            .mockResolvedValue(pageData[1].configs)           // recovery refresh
        const user = userEvent.setup()
        renderPage()

        await openEdit(user)
        await user.click(screen.getByRole('button', { name: 'Save allocation' }))

        expect(await screen.findByText('Change Succeeded, Refresh Failed')).toBeTruthy()
        await user.click(screen.getByRole('button', { name: 'Refresh QBO Config Data' }))

        await waitFor(() => expect(screen.queryByText('Edit monthly allocation')).toBeNull())
        expect(screen.queryByText('Monthly allocation')).toBeNull()
        expect(putMonthlyAllocation).toHaveBeenCalledTimes(1)
    })
})