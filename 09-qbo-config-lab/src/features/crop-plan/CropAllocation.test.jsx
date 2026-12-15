// @vitest-environment jsdom
// features/crop-plan/CropAllocation.test.jsx
//
// Interaction tests for crop allocation on the crop plan page: coverage and badges,
// the allocation session, editing and every write outcome. Test names follow the
// contract doc, section 5; the IDs in each describe/it point back to section 4.

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act, cleanup, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import Overview from './Overview.jsx'
import { ApiError } from '../../ApiError.js'

// ---------------------------------------------------------------------------
// API fakes, at the adapter boundary
// ---------------------------------------------------------------------------
vi.mock('./cropPlanApi.js', () => ({
    getCropPlan: vi.fn(),
    createCropPlan: vi.fn(),
    getCropPlanCategory: vi.fn(),
}))
vi.mock('../monthly-allocation/cropAllocationApi.js', () => ({
    getCropAllocationCoverage: vi.fn(),
    getCropAllocation: vi.fn(),
    putCropAllocation: vi.fn(),
    putCropAllocationAll: vi.fn(),
}))
vi.mock('../clients/clientApi.js', () => ({ getClients: vi.fn() }))
vi.mock('../crops/cropsApi.js', () => ({ getCrops: vi.fn() }))
vi.mock('../revisions/revisionsApi.js', () => ({ getRevisions: vi.fn() }))
vi.mock('../forecast-years/forecastYearsApi.js', () => ({ getForecastYears: vi.fn() }))

import { getCropPlan, createCropPlan, getCropPlanCategory } from './cropPlanApi.js'
import {
    getCropAllocationCoverage,
    getCropAllocation,
    putCropAllocation,
    putCropAllocationAll,
} from '../monthly-allocation/cropAllocationApi.js'
import { getClients } from '../clients/clientApi.js'
import { getCrops } from '../crops/cropsApi.js'
import { getRevisions } from '../revisions/revisionsApi.js'
import { getForecastYears } from '../forecast-years/forecastYearsApi.js'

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

function renderPage(url = '/crop-plans?client=1&year=2026&revision=1') {
    return render(
        <MemoryRouter initialEntries={[url]}>
            <Overview />
        </MemoryRouter>
    )
}

async function cropCard(name) {
    const heading = await screen.findByRole('heading', { name })
    return heading.closest('.crop-card')
}

const allocationButton = async (cropName) =>
    within(await cropCard(cropName)).getByRole('button', { name: 'Allocation' })

const allocationDialog = () => screen.getByRole('dialog', { name: /Monthly allocation/ })
const queryAllocationDialog = () => screen.queryByRole('dialog', { name: /Monthly allocation/ })

// Opens a crop's allocation and waits for the view (the GET has resolved)
async function openAllocation(user, cropName = 'Durum') {
    await user.click(await allocationButton(cropName))
    await within(allocationDialog()).findByRole('heading', { name: 'Current production' })
    return allocationDialog()
}

// Source tabs carry " (not configured)" in their accessible name when empty
const sourceTab = (dialog, name) => within(dialog).getByRole('button', { name: new RegExp(`^${name}`) })

async function startEdit(user, dialog) {
    await user.click(within(dialog).getByRole('button', { name: /^(Edit|Configure) allocation$/ }))
    return within(dialog).getByRole('button', { name: 'Save' })
}

const badgeText = async (cropName) => within(await cropCard(cropName)).queryByText(/missing$/)?.textContent ?? null

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const catalogs = {
    clients: [{ id: 1, name: 'Farm A' }, { id: 2, name: 'Farm B' }],
    crops: [{ id: 1, name: 'Durum' }, { id: 2, name: 'Canola' }, { id: 3, name: 'Barley' }],
    revisions: [
        { id: 1, revision_order: 1, name: 'Pre-seeding' },
        { id: 2, revision_order: 2, name: 'Post-seeding' },
    ],
    forecast_years: [{ forecast_year: 2026 }, { forecast_year: 2027 }],
    categories: [
        { key: 'acres', crop_year: 'current', label: 'Acres', unit: 'ac' },
        { key: 'unit_price', crop_year: 'current', label: 'Unit Price', unit: '$/bu' },
        { key: 'yield', crop_year: 'current', label: 'Yield / Acre', unit: 'bu/ac' },
        { key: 'prior.quantity_inventory', crop_year: 'prior', label: 'Opening Inventory', unit: 'bu' },
        { key: 'prior.unit_price', crop_year: 'prior', label: 'Unit Price (Prior)', unit: '$/bu' },
        { key: 'chem_cost', crop_year: 'current', label: 'Chem', unit: '$/ac' },
        { key: 'fert_cost', crop_year: 'current', label: 'Fert', unit: '$/ac' },
        { key: 'fuel_cost', crop_year: 'current', label: 'Fuel', unit: '$/ac' },
        { key: 'rent_cost', crop_year: 'current', label: 'Rent', unit: '$/ac' },
        { key: 'seed_cost', crop_year: 'current', label: 'Seed', unit: '$/ac' },
    ],
}

// The 7 crop allocation sources, as fixed in Overview
const ALL_SOURCES = [1, 2, 11, 12, 18, 34, 13]

let nextId = 1
const planRow = ({ clientId = 1, cropId = 1, revisionId = 1, categoryKey = 'acres', value = 2000 } = {}) => ({
    id: nextId++,
    clientId,
    forecastYear: 2026,
    cropId,
    revisionId,
    categoryKey,
    value,
    createdBy: 'Test User',
    memo: null,
    createdAt: '2026-12-11T14:56:15Z',
})

const pairs = (clientId, cropId, sourceIds) =>
    sourceIds.map(source_id => ({ client_id: clientId, forecast_year: 2026, crop_id: cropId, source_id }))

const allocRow = (sourceId, monthId, perc) => ({
    client_id: 1, forecast_year: 2026, crop_id: 1, source_id: sourceId, month_id: monthId, perc,
    modified_by: 'Test User', modified_at: '2026-12-14T09:00:00',
})

// Farm A: Durum (fully covered) and Canola (2 sources missing). Farm B: Canola, nothing covered.
let plans
const coverage = {
    1: [...pairs(1, 1, ALL_SOURCES), ...pairs(1, 2, [1, 2, 11, 12, 18])],
    2: [],
}
// Durum's Current production: Sep 10, Oct 20, Nov 10 → Manual, 40% total. Nothing else configured.
const durumAllocation = [allocRow(1, 9, 10), allocRow(1, 10, 20), allocRow(1, 11, 10)]

beforeEach(() => {
    vi.clearAllMocks()
    plans = {
        1: [planRow({ clientId: 1, cropId: 1 }), planRow({ clientId: 1, cropId: 2 })],
        2: [planRow({ clientId: 2, cropId: 2 })],
    }
    getClients.mockResolvedValue(catalogs.clients)
    getCrops.mockResolvedValue(catalogs.crops)
    getRevisions.mockResolvedValue(catalogs.revisions)
    getForecastYears.mockResolvedValue(catalogs.forecast_years)
    getCropPlanCategory.mockResolvedValue(catalogs.categories)
    getCropPlan.mockImplementation(async (clientId) => plans[clientId] ?? [])
    createCropPlan.mockImplementation(async (body) => {
        const row = planRow({ clientId: body.clientId, cropId: body.cropId, categoryKey: body.categoryKey, value: body.value })
        plans[String(body.clientId)].push(row)
        return row
    })
    getCropAllocationCoverage.mockImplementation(async (clientId) => coverage[clientId] ?? [])
    getCropAllocation.mockResolvedValue(durumAllocation)
    putCropAllocation.mockResolvedValue(undefined)
    putCropAllocationAll.mockResolvedValue(undefined)
})

afterEach(() => {
    cleanup()
})

// ===========================================================================
// 4.1 Coverage and badges
// ===========================================================================
describe('Coverage and badges', () => {
    it('requests coverage once per valid context (COV-1, COV-6)', async () => {
        renderPage()
        await screen.findByRole('heading', { name: 'Durum' })

        await waitFor(() => expect(getCropAllocationCoverage).toHaveBeenCalledTimes(1))
        expect(getCropAllocationCoverage).toHaveBeenCalledWith('1', '2026')
    })

    it('requests no coverage for an invalid context (COV-6)', async () => {
        renderPage('/crop-plans?client=99&year=2026&revision=1')

        await screen.findByText(/doesn't match a known client, year, or revision/)
        expect(getCropAllocationCoverage).not.toHaveBeenCalled()
    })

    it('coverage load leaves the page interactive (COV-1)', async () => {
        const pending = deferred()
        getCropAllocationCoverage.mockReturnValue(pending.promise)
        renderPage()

        // coverage is still loading, yet nothing is blocked
        expect((await allocationButton('Durum')).disabled).toBe(false)
        const loading = screen.queryByText('Loading Crop Plan ...')
        expect(loading === null || !loading.closest('dialog').open).toBe(true)

        await act(async () => { pending.resolve(coverage[1]) })
    })

    it('badges incomplete persisted crops in every revision (COV-2)', async () => {
        const user = userEvent.setup()
        renderPage()

        await waitFor(async () => expect(await badgeText('Canola')).toBe('2 missing'))
        expect(await badgeText('Durum')).toBeNull()

        await user.click(screen.getByRole('button', { name: '2 · Post-seeding' }))

        expect(await badgeText('Canola')).toBe('2 missing')
        expect(getCropAllocationCoverage).toHaveBeenCalledTimes(1)
    })

    it('draft crop has no allocation entry point (COV-3, COV-7)', async () => {
        const user = userEvent.setup()
        renderPage()
        await screen.findByRole('heading', { name: 'Durum' })

        await user.selectOptions(screen.getByLabelText('Add crop'), '3')
        const draft = await cropCard('Barley')
        expect(within(draft).getByText('Draft')).toBeTruthy()
        expect(within(draft).queryByRole('button', { name: 'Allocation' })).toBeNull()
        expect(within(draft).queryByText(/missing$/)).toBeNull()

        // first field save makes it persisted: entry point appears, badge from existing coverage
        await user.click(within(draft).getByText('Acres').closest('button'))
        await user.type(await screen.findByLabelText(/New Value/), '1200')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(async () =>
            expect(within(await cropCard('Barley')).getByRole('button', { name: 'Allocation' })).toBeTruthy())
        expect(await badgeText('Barley')).toBe('7 missing')
        expect(getCropAllocationCoverage).toHaveBeenCalledTimes(1)     // no refetch
    })

    it('coverage failure hides badges without an error dialog (COV-4)', async () => {
        getCropAllocationCoverage.mockRejectedValue(new ApiError('refresh-coverage', 'COVERAGE_ERROR', 'down'))
        const user = userEvent.setup()
        renderPage()

        expect(await screen.findByText(/Allocation coverage couldn't be loaded/)).toBeTruthy()
        expect(await badgeText('Canola')).toBeNull()
        expect(screen.queryByText('Crop Plan Failed to Load')).toBeNull()

        // field editing and allocation both still work
        expect((await allocationButton('Durum')).disabled).toBe(false)
        await user.click(within(await cropCard('Durum')).getByText('Acres').closest('button'))
        expect(await screen.findByLabelText(/New Value/)).toBeTruthy()
    })

    it('stale coverage response is ignored (COV-5)', async () => {
        const farmA = deferred()
        getCropAllocationCoverage.mockImplementation((clientId) =>
            clientId === '1' ? farmA.promise : Promise.resolve(coverage[2]))
        const user = userEvent.setup()
        renderPage()
        await screen.findByRole('heading', { name: 'Durum' })

        await user.selectOptions(screen.getByLabelText('Client'), '2')
        await waitFor(async () => expect(await badgeText('Canola')).toBe('7 missing'))

        // Farm A's coverage would make Canola complete; it must not land on Farm B
        await act(async () => { farmA.resolve([...pairs(1, 2, ALL_SOURCES)]) })

        expect(await badgeText('Canola')).toBe('7 missing')
    })

    it('revision change closes session without coverage refetch (COV-10, VIEW-10)', async () => {
        const user = userEvent.setup()
        renderPage()
        await openAllocation(user)

        await user.click(screen.getByRole('button', { name: '2 · Post-seeding' }))

        await waitFor(() => expect(queryAllocationDialog()).toBeNull())
        expect(getCropAllocationCoverage).toHaveBeenCalledTimes(1)
    })

    it('coverage refresh closes an open session (COV-11)', async () => {
        const user = userEvent.setup()
        renderPage()
        await openAllocation(user)

        // a client change runs refreshCoverage; coming back must not resurrect the session
        await user.selectOptions(screen.getByLabelText('Client'), '2')
        await screen.findByRole('heading', { name: 'Canola' })
        await user.selectOptions(screen.getByLabelText('Client'), '1')
        await screen.findByRole('heading', { name: 'Durum' })

        expect(queryAllocationDialog()).toBeNull()
        expect(getCropAllocationCoverage).toHaveBeenCalledTimes(3)
    })
})

// ===========================================================================
// 4.2 Opening and viewing
// ===========================================================================
describe('Opening and viewing', () => {
    it('opens session with one GET, view after success (VIEW-1)', async () => {
        const pending = deferred()
        getCropAllocation.mockReturnValue(pending.promise)
        const user = userEvent.setup()
        renderPage()

        await user.click(await allocationButton('Durum'))

        expect(getCropAllocation).toHaveBeenCalledTimes(1)
        expect(getCropAllocation).toHaveBeenCalledWith(1, 2026, 1)
        const dialog = allocationDialog()
        expect(within(dialog).getByText('Loading allocation…')).toBeTruthy()
        expect(within(dialog).queryByRole('heading', { name: 'Current production' })).toBeNull()

        await act(async () => { pending.resolve(durumAllocation) })

        expect(await within(dialog).findByRole('heading', { name: 'Current production' })).toBeTruthy()
        expect(within(dialog).getByText('Saved schedule · Manual')).toBeTruthy()
        expect(sourceTab(dialog, 'Current production').getAttribute('aria-pressed')).toBe('true')
    })

    it('empty schedule shows every source unconfigured (VIEW-1, VIEW-2)', async () => {
        getCropAllocation.mockResolvedValue([])
        const user = userEvent.setup()
        renderPage()

        const dialog = await openAllocation(user)

        const tabs = within(within(dialog).getByRole('group', { name: 'Financial source' })).getAllByRole('button')
        expect(tabs).toHaveLength(7)
        expect(tabs.every(tab => /\(not configured\)$/.test(tab.textContent))).toBe(true)
        expect(within(dialog).getByText('Not configured')).toBeTruthy()
        expect(within(dialog).getByText('No monthly allocation configured for this source.')).toBeTruthy()
        expect(within(dialog).getByRole('button', { name: 'Configure allocation' })).toBeTruthy()
    })

    it('renders all seven tabs and marks unconfigured (VIEW-2, VIEW-4)', async () => {
        const user = userEvent.setup()
        renderPage()

        const dialog = await openAllocation(user)

        const tabs = within(within(dialog).getByRole('group', { name: 'Financial source' })).getAllByRole('button')
        expect(tabs.map(tab => tab.textContent.replace(' (not configured)', ''))).toEqual(
            ['Current production', 'Prior inventory', 'Chemical', 'Fertilizer', 'Fuel', 'Rent', 'Seed']
        )
        expect(sourceTab(dialog, 'Current production').textContent).not.toMatch(/not configured/)
        expect(sourceTab(dialog, 'Prior inventory').textContent).toMatch(/not configured/)

        // 12 months, zeros greyed, percentages only, total
        const months = within(within(dialog).getByRole('list', { name: 'Monthly percentages' })).getAllByRole('listitem')
        expect(months).toHaveLength(12)
        expect(months[0].textContent).toBe('Jan0.00%')
        expect(months[0].className).toMatch(/crop-alloc__cell--zero/)
        expect(months[9].textContent).toBe('Oct20.00%')
        expect(months[9].className).not.toMatch(/--zero/)
        expect(within(dialog).getByText('40.00%')).toBeTruthy()
        expect(within(dialog).queryByText(/\$/)).toBeNull()
    })

    it('tab switch sends no request (VIEW-3)', async () => {
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)

        await user.click(sourceTab(dialog, 'Prior inventory'))

        expect(within(dialog).getByRole('heading', { name: 'Prior inventory' })).toBeTruthy()
        expect(within(dialog).getByText('Not configured')).toBeTruthy()
        expect(getCropAllocation).toHaveBeenCalledTimes(1)
    })

    it('schedule GET failure closes session with dismiss (VIEW-5)', async () => {
        getCropAllocation.mockRejectedValue(new ApiError('dismiss', 'REFRESH_ERROR', 'down'))
        const user = userEvent.setup()
        renderPage()

        await user.click(await allocationButton('Durum'))

        expect(await screen.findByText('Crop Allocation Failed to Load')).toBeTruthy()
        expect(queryAllocationDialog()).toBeNull()

        await user.click(screen.getByRole('button', { name: 'Close' }))

        await waitFor(() => expect(screen.queryByText('Crop Allocation Failed to Load')).toBeNull())
        expect(queryAllocationDialog()).toBeNull()
        expect(getCropAllocation).toHaveBeenCalledTimes(1)          // nothing retried
    })

    it.each(['resolve', 'reject'])(
        'stale schedule response shows nothing and reports nothing: late %s (VIEW-6)',
        async (outcome) => {
            const pending = deferred()
            getCropAllocation.mockReturnValue(pending.promise)
            const user = userEvent.setup()
            renderPage()

            await user.click(await allocationButton('Durum'))
            await user.click(screen.getByRole('button', { name: '2 · Post-seeding' }))   // closes the session
            await waitFor(() => expect(queryAllocationDialog()).toBeNull())

            await act(async () => {
                if (outcome === 'resolve') pending.resolve(durumAllocation)
                else pending.reject(new ApiError('dismiss', 'REFRESH_ERROR', 'down'))
            })

            expect(queryAllocationDialog()).toBeNull()
            expect(screen.queryByText('Crop Allocation Failed to Load')).toBeNull()
        }
    )

    it('allocation opens and saves in any revision (VIEW-7)', async () => {
        const user = userEvent.setup()
        renderPage('/crop-plans?client=1&year=2026&revision=2')

        const dialog = await openAllocation(user)
        await startEdit(user, dialog)
        await user.click(within(dialog).getByRole('button', { name: 'Even' }))
        await user.click(within(dialog).getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(putCropAllocation).toHaveBeenCalledTimes(1))
    })

    it('allocation buttons disabled while busy (VIEW-8)', async () => {
        const pending = deferred()
        createCropPlan.mockReturnValue(pending.promise)
        const user = userEvent.setup()
        renderPage()

        await user.click(within(await cropCard('Durum')).getByText('Acres').closest('button'))
        await user.type(await screen.findByLabelText(/New Value/), '2500')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        expect((await allocationButton('Durum')).disabled).toBe(true)
        expect((await allocationButton('Canola')).disabled).toBe(true)

        await act(async () => { pending.resolve(planRow()) })
    })

    it('reopening sends a fresh GET (VIEW-5, VIEW-11)', async () => {
        const user = userEvent.setup()
        renderPage()

        const dialog = await openAllocation(user)
        await user.click(within(dialog).getByRole('button', { name: 'Close' }))
        await waitFor(() => expect(queryAllocationDialog()).toBeNull())

        await openAllocation(user)

        expect(getCropAllocation).toHaveBeenCalledTimes(2)
    })
})

// ===========================================================================
// 4.3 Editing
// ===========================================================================
describe('Editing', () => {
    it('edit locks the source and resets apply-to-all (EDIT-1, EDIT-2, EDIT-3)', async () => {
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)

        await startEdit(user, dialog)

        // Current production classifies as Manual and pre-fills it
        expect(within(dialog).getByRole('button', { name: 'Manual' }).getAttribute('aria-pressed')).toBe('true')
        expect(within(dialog).getByLabelText('Sep (%)').value).toBe('10')
        expect(within(dialog).getByLabelText('Jan (%)').value).toBe('')
        expect(sourceTab(dialog, 'Prior inventory').disabled).toBe(true)

        const applyToAll = () => within(dialog).getByRole('checkbox', { name: 'Apply this schedule to all crops' })
        expect(applyToAll().checked).toBe(false)
        await user.click(applyToAll())
        expect(applyToAll().checked).toBe(true)

        await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
        await startEdit(user, dialog)

        expect(applyToAll().checked).toBe(false)
    })

    it('replace line reflects scope (EDIT-4)', async () => {
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)
        await startEdit(user, dialog)

        expect(within(dialog).getByText(/Saving replaces Durum's Current production schedule\./)).toBeTruthy()

        await user.click(within(dialog).getByRole('checkbox', { name: 'Apply this schedule to all crops' }))

        expect(within(dialog).getByText(/replaces the Current production schedule for every crop in this client and forecast year/)).toBeTruthy()
    })

    it.each([
        ['Even', async () => {}, { month_ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], percs: Array(12).fill(100 / 12) }],
        ['Spread', async (user, dialog) => {
            await user.click(within(dialog).getByRole('button', { name: /^Apr/ }))
            await user.click(within(dialog).getByRole('button', { name: /^May/ }))
        }, { month_ids: [4, 5], percs: [50, 50] }],
        ['Manual', async (user, dialog) => {
            await user.type(within(dialog).getByLabelText('Jan (%)'), '25')
            await user.type(within(dialog).getByLabelText('Mar (%)'), '15')
        }, { month_ids: [1, 3], percs: [25, 15] }],
    ])('single-crop payload per mode: %s (EDIT-5)', async (method, fill, expected) => {
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)
        await user.click(sourceTab(dialog, 'Prior inventory'))     // empty source: no pre-fill
        await startEdit(user, dialog)

        await user.click(within(dialog).getByRole('button', { name: method }))
        await fill(user, dialog)
        await user.click(within(dialog).getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(putCropAllocation).toHaveBeenCalledTimes(1))
        expect(putCropAllocation).toHaveBeenCalledWith({
            client_id: 1,
            forecast_year: 2026,
            crop_id: 1,
            source_id: 2,
            ...expected,
        })
        expect(putCropAllocationAll).not.toHaveBeenCalled()
    })

    it('all-crops sends persisted crop IDs only (EDIT-6)', async () => {
        const user = userEvent.setup()
        renderPage()
        await screen.findByRole('heading', { name: 'Durum' })
        await user.selectOptions(screen.getByLabelText('Add crop'), '3')     // Barley stays a draft
        await cropCard('Barley')

        const dialog = await openAllocation(user, 'Durum')
        await startEdit(user, dialog)
        await user.click(within(dialog).getByRole('button', { name: 'Even' }))
        await user.click(within(dialog).getByRole('checkbox', { name: 'Apply this schedule to all crops' }))
        await user.click(within(dialog).getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(putCropAllocationAll).toHaveBeenCalledTimes(1))
        const body = putCropAllocationAll.mock.calls[0][0]
        expect([...body.crop_ids].sort()).toEqual([1, 2])
        expect(body).not.toHaveProperty('crop_id')
        expect(body.source_id).toBe(1)
        expect(putCropAllocation).not.toHaveBeenCalled()
    })

    it('manual all-blank is blocked (EDIT-7)', async () => {
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)
        await user.click(sourceTab(dialog, 'Prior inventory'))
        await startEdit(user, dialog)                               // opens on Manual, all blank

        await user.type(within(dialog).getByLabelText('Feb (%)'), '0')
        await user.click(within(dialog).getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Invalid Allocation')).toBeTruthy()
        expect(putCropAllocation).not.toHaveBeenCalled()

        await user.click(screen.getByRole('button', { name: 'Close' }))

        expect(within(dialog).getByLabelText('Feb (%)').value).toBe('0')   // still editing, draft intact
    })

    it('successful save closes session and refetches coverage (COV-8, EDIT-8)', async () => {
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)
        await startEdit(user, dialog)
        await user.click(within(dialog).getByRole('button', { name: 'Even' }))
        await user.click(within(dialog).getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(queryAllocationDialog()).toBeNull())
        expect(getCropAllocationCoverage).toHaveBeenCalledTimes(2)
        expect(getCropPlan).toHaveBeenCalledTimes(1)                // crop plan not refreshed
    })

    it('successful save with coverage failure keeps dialogs closed (COV-9, EDIT-8)', async () => {
        getCropAllocationCoverage
            .mockResolvedValueOnce(coverage[1])                                           // initial
            .mockRejectedValueOnce(new ApiError('refresh-coverage', 'COVERAGE_ERROR', 'x'))  // after the write
            .mockResolvedValue(coverage[1])                                               // recovery
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)
        await startEdit(user, dialog)
        await user.click(within(dialog).getByRole('button', { name: 'Even' }))
        await user.click(within(dialog).getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Change Succeeded, Refresh Failed')).toBeTruthy()
        expect(queryAllocationDialog()).toBeNull()

        await user.click(screen.getByRole('button', { name: 'Refresh Allocation Coverage' }))

        await waitFor(() => expect(getCropAllocationCoverage).toHaveBeenCalledTimes(3))
        expect(queryAllocationDialog()).toBeNull()
        expect(putCropAllocation).toHaveBeenCalledTimes(1)
    })

    it('rejected write keeps draft and scope without refetch (EDIT-9)', async () => {
        putCropAllocationAll.mockRejectedValue(
            new ApiError('non-retryable', 'INVALID_REFERENCE', 'The client, forecast year, source, or crop does not exist.')
        )
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)
        await startEdit(user, dialog)
        await user.type(within(dialog).getByLabelText('Dec (%)'), '5')
        await user.click(within(dialog).getByRole('checkbox', { name: 'Apply this schedule to all crops' }))
        await user.click(within(dialog).getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Request Rejected')).toBeTruthy()
        await user.click(screen.getByRole('button', { name: 'Close' }))

        expect(within(allocationDialog()).getByLabelText('Dec (%)').value).toBe('5')
        expect(within(allocationDialog()).getByRole('checkbox', { name: 'Apply this schedule to all crops' }).checked).toBe(true)
        expect(getCropAllocationCoverage).toHaveBeenCalledTimes(1)
    })

    it('unknown outcome recovers by closing and refetching coverage (EDIT-10)', async () => {
        putCropAllocation.mockRejectedValue(new TypeError('Failed to fetch'))    // not an ApiError
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)
        await startEdit(user, dialog)
        await user.click(within(dialog).getByRole('button', { name: 'Even' }))
        await user.click(within(dialog).getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Operation Outcome Unknown')).toBeTruthy()
        await user.click(screen.getByRole('button', { name: 'Refresh Allocation Coverage' }))

        await waitFor(() => expect(queryAllocationDialog()).toBeNull())
        expect(getCropAllocationCoverage).toHaveBeenCalledTimes(2)
        expect(getCropAllocation).toHaveBeenCalledTimes(1)          // no automatic re-read
        expect(putCropAllocation).toHaveBeenCalledTimes(1)          // no retry
    })

    it('double save sends one request (EDIT-11)', async () => {
        const pending = deferred()
        putCropAllocation.mockReturnValue(pending.promise)
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)
        const save = await startEdit(user, dialog)
        await user.click(within(dialog).getByRole('button', { name: 'Even' }))

        await user.click(save)
        await user.click(save)

        expect(putCropAllocation).toHaveBeenCalledTimes(1)
        await act(async () => { pending.resolve(undefined) })
    })

    it('cancel returns to same source without a GET (EDIT-12)', async () => {
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)
        await user.click(sourceTab(dialog, 'Prior inventory'))
        await startEdit(user, dialog)

        await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

        expect(within(dialog).getByRole('heading', { name: 'Prior inventory' })).toBeTruthy()
        expect(within(dialog).getByRole('button', { name: 'Configure allocation' })).toBeTruthy()
        expect(getCropAllocation).toHaveBeenCalledTimes(1)
    })

    it('write completes across context change (EDIT-13)', async () => {
        const pending = deferred()
        putCropAllocation.mockReturnValue(pending.promise)
        const user = userEvent.setup()
        renderPage()
        const dialog = await openAllocation(user)
        await startEdit(user, dialog)
        await user.click(within(dialog).getByRole('button', { name: 'Even' }))
        await user.click(within(dialog).getByRole('button', { name: 'Save' }))

        // leave for Farm B while the write is in flight
        await user.selectOptions(screen.getByLabelText('Client'), '2')
        await waitFor(async () => expect(await badgeText('Canola')).toBe('7 missing'))

        await act(async () => { pending.resolve(undefined) })

        expect(putCropAllocation).toHaveBeenCalledTimes(1)
        expect(queryAllocationDialog()).toBeNull()
        // Farm B's badges still come from Farm B's coverage
        expect(await badgeText('Canola')).toBe('7 missing')
        expect(getCropAllocationCoverage).not.toHaveBeenLastCalledWith('1', '2026')
    })
})

// ===========================================================================
// 4.4 Existing crop plan behaviour
// ===========================================================================
describe('Existing crop plan behaviour', () => {
    it('crop field write still recovers with refresh (CP-1)', async () => {
        createCropPlan.mockRejectedValue(new TypeError('Failed to fetch'))
        const user = userEvent.setup()
        renderPage()

        await user.click(within(await cropCard('Durum')).getByText('Acres').closest('button'))
        await user.type(await screen.findByLabelText(/New Value/), '2500')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Operation Outcome Unknown')).toBeTruthy()
        await user.click(screen.getByRole('button', { name: 'Refresh Crop Plan Data' }))

        await waitFor(() => expect(getCropPlan).toHaveBeenCalledTimes(2))
        expect(getCropAllocationCoverage).toHaveBeenCalledTimes(1)   // crop writes never refetch coverage
    })

    it('a successful crop field write refreshes the plan, not coverage (CP-1)', async () => {
        const user = userEvent.setup()
        renderPage()

        await user.click(within(await cropCard('Durum')).getByText('Acres').closest('button'))
        await user.type(await screen.findByLabelText(/New Value/), '2500')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(getCropPlan).toHaveBeenCalledTimes(2))
        expect(getCropAllocationCoverage).toHaveBeenCalledTimes(1)
    })
})