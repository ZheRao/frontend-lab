// @vitest-environment jsdom
// features/crop-plan/CropPlan.test.jsx
//
// Interaction tests for the crop plan page: the guarantees the system already enforces,
// locked in before the allocation work changes it.

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act, cleanup, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import Overview from './Overview.jsx'
import { ApiError } from '../../ApiError.js'

// ---------------------------------------------------------------------------
// API fakes. getCropPlan is faked at the adapter boundary, so it returns
// camelCase rows, exactly what fromApiCropPlan produces.
// ---------------------------------------------------------------------------
vi.mock('./cropPlanApi.js', () => ({
    getCropPlan: vi.fn(),
    createCropPlan: vi.fn(),
    getCropPlanCategory: vi.fn(),
}))
vi.mock('../clients/clientApi.js', () => ({ getClients: vi.fn() }))
vi.mock('../crops/cropsApi.js', () => ({ getCrops: vi.fn() }))
vi.mock('../revisions/revisionsApi.js', () => ({ getRevisions: vi.fn() }))
vi.mock('../forecast-years/forecastYearsApi.js', () => ({ getForecastYears: vi.fn() }))
vi.mock('../monthly-allocation/cropAllocationApi.js', () => ({
    getCropAllocationCoverage: vi.fn(),
    getCropAllocation: vi.fn(),
    putCropAllocation: vi.fn(),
    putCropAllocationAll: vi.fn(),
}))

import { getCropPlan, createCropPlan, getCropPlanCategory } from './cropPlanApi.js'
import { getClients } from '../clients/clientApi.js'
import { getCrops } from '../crops/cropsApi.js'
import { getRevisions } from '../revisions/revisionsApi.js'
import { getForecastYears } from '../forecast-years/forecastYearsApi.js'
import { getCropAllocationCoverage } from '../monthly-allocation/cropAllocationApi.js'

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

// A crop card, found by its crop name
async function cropCard(name) {
    const heading = await screen.findByRole('heading', { name })
    return heading.closest('.crop-card')
}

// Click a field inside a crop card by its label, and wait for the editor
async function openField(user, cropName, label) {
    const card = await cropCard(cropName)
    await user.click(within(card).getByText(label).closest('button'))
    await screen.findByLabelText(/New Value/)
}

const valueInput = () => screen.getByLabelText(/New Value/)
const memoInput = () => screen.getByLabelText(/Memo/)
const isPressed = (name) => screen.getByRole('button', { name }).getAttribute('aria-pressed') === 'true'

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
    // Every key in the real cardGroups must exist here, or CropCard cannot render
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

// camelCase, as returned by the adapter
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

// Farm A grows Durum, Farm B grows Canola: the screen shows whose plan is loaded
const plans = {
    1: [planRow({ clientId: 1, cropId: 1 })],
    2: [planRow({ clientId: 2, cropId: 2 })],
}

beforeEach(() => {
    vi.clearAllMocks()
    getClients.mockResolvedValue(catalogs.clients)
    getCrops.mockResolvedValue(catalogs.crops)
    getRevisions.mockResolvedValue(catalogs.revisions)
    getForecastYears.mockResolvedValue(catalogs.forecast_years)
    getCropPlanCategory.mockResolvedValue(catalogs.categories)
    getCropPlan.mockImplementation(async (clientId) => plans[clientId] ?? [])
    createCropPlan.mockImplementation(async (body) => ({ ...planRow(), ...body }))
    getCropAllocationCoverage.mockResolvedValue([])
})

afterEach(() => {
    cleanup()
})

// ===========================================================================
// Startup
// ===========================================================================
describe('Startup', () => {
    it('does not request the plan until the catalogs have loaded', async () => {
        const gate = deferred()
        getClients.mockReturnValue(gate.promise.then(() => catalogs.clients))
        getCrops.mockReturnValue(gate.promise.then(() => catalogs.crops))
        getRevisions.mockReturnValue(gate.promise.then(() => catalogs.revisions))
        getForecastYears.mockReturnValue(gate.promise.then(() => catalogs.forecast_years))
        getCropPlanCategory.mockReturnValue(gate.promise.then(() => catalogs.categories))

        renderPage()
        await act(async () => {})                     // let mount effects run

        expect(getCropPlan).not.toHaveBeenCalled()

        await act(async () => { gate.resolve() })

        expect(await screen.findByRole('heading', { name: 'Durum' })).toBeTruthy()
        expect(getCropPlan).toHaveBeenCalledTimes(1)
        expect(getCropPlan).toHaveBeenCalledWith('1', '2026')
    })

    it('re-initialize after a failed catalog load reloads the catalogs, not the plan', async () => {
        getCrops
            .mockRejectedValueOnce(new Error('backend down'))
            .mockResolvedValue(catalogs.crops)
        const user = userEvent.setup()

        renderPage()

        expect(await screen.findByText('Crop Plan Failed to Initialize')).toBeTruthy()
        expect(getCropPlan).not.toHaveBeenCalled()

        await user.click(screen.getByRole('button', { name: 're-initialize' }))

        await waitFor(() => expect(getCrops).toHaveBeenCalledTimes(2))
        expect(await screen.findByRole('heading', { name: 'Durum' })).toBeTruthy()
    })
})

// ===========================================================================
// Context: the URL drives what is loaded and shown
// ===========================================================================
describe('Context', () => {
    it('a URL without a client asks for a selection and loads no plan', async () => {
        renderPage('/crop-plans?year=2026')

        expect(await screen.findByText('Select a client and a forecast year to see its crop plan.')).toBeTruthy()
        expect(getCropPlan).not.toHaveBeenCalled()
    })

    it('a URL with an unknown client shows the invalid-link message and no crops', async () => {
        renderPage('/crop-plans?client=99&year=2026&revision=1')

        expect(await screen.findByText(/doesn't match a known client, year, or revision/)).toBeTruthy()
        expect(screen.queryByRole('heading', { name: 'Durum' })).toBeNull()
    })

    it('ignores a slow plan response for a client the user has already left', async () => {
        const farmA = deferred()
        getCropPlan.mockImplementation((clientId) =>
            clientId === '1' ? farmA.promise.then(() => plans[1]) : Promise.resolve(plans[2]))
        const user = userEvent.setup()

        renderPage()
        await waitFor(() => expect(getCropPlan).toHaveBeenCalledWith('1', '2026'))

        await user.selectOptions(screen.getByLabelText('Client'), '2')
        expect(await screen.findByRole('heading', { name: 'Canola' })).toBeTruthy()

        await act(async () => { farmA.resolve() })

        expect(screen.queryByRole('heading', { name: 'Durum' })).toBeNull()
        expect(screen.getByRole('heading', { name: 'Canola' })).toBeTruthy()
    })

    it('a failed plan load shows an error, and its recovery reloads the plan', async () => {
        getCropPlan
            .mockRejectedValueOnce(new ApiError('refresh', 'REFRESH_ERROR', 'could not load'))
            .mockResolvedValue(plans[1])
        const user = userEvent.setup()

        renderPage()

        expect(await screen.findByText('Crop Plan Failed to Load')).toBeTruthy()
        await user.click(screen.getByRole('button', { name: 'Refresh Crop Plan Data' }))

        expect(await screen.findByRole('heading', { name: 'Durum' })).toBeTruthy()
        expect(getCropPlan).toHaveBeenCalledTimes(2)
    })
})

// ===========================================================================
// Revisions
// ===========================================================================
describe('Revisions', () => {
    it('with no crop data, only revision 1 is offered', async () => {
        getCropPlan.mockResolvedValue([])
        renderPage()

        expect(await screen.findByText('No crops configured for this year yet.')).toBeTruthy()
        expect(screen.getByRole('button', { name: '1 · Pre-seeding' })).toBeTruthy()
        expect(screen.queryByRole('button', { name: '2 · Post-seeding' })).toBeNull()
    })

    it('with crop data, every revision is offered', async () => {
        renderPage()

        await screen.findByRole('heading', { name: 'Durum' })
        expect(screen.getByRole('button', { name: '1 · Pre-seeding' })).toBeTruthy()
        expect(screen.getByRole('button', { name: '2 · Post-seeding' })).toBeTruthy()
    })

    it('switching revision re-resolves the loaded rows without fetching again', async () => {
        const user = userEvent.setup()
        renderPage()

        await screen.findByRole('heading', { name: 'Durum' })
        await user.click(screen.getByRole('button', { name: '2 · Post-seeding' }))

        expect(isPressed('2 · Post-seeding')).toBe(true)
        expect(getCropPlan).toHaveBeenCalledTimes(1)
    })

    it('a revision 1 value viewed in revision 2 is shown as inherited', async () => {
        const user = userEvent.setup()
        renderPage('/crop-plans?client=1&year=2026&revision=2')

        await openField(user, 'Durum', 'Acres')

        expect(screen.getByText('Inherited from Rev 1 · Pre-seeding')).toBeTruthy()
        expect(screen.getByText('No edits in Rev 2')).toBeTruthy()
    })

    it('a value saved in the selected revision is shown as local', async () => {
        const user = userEvent.setup()
        renderPage()

        await openField(user, 'Durum', 'Acres')

        expect(screen.getByText('Saved in this revision')).toBeTruthy()
    })
})

// ===========================================================================
// Adding a crop
// ===========================================================================
describe('Adding a crop', () => {
    it('only crops not already in the plan can be added', async () => {
        renderPage()
        await screen.findByRole('heading', { name: 'Durum' })

        const select = screen.getByLabelText('Add crop')
        const options = within(select).getAllByRole('option').map(o => o.textContent.trim())

        expect(options).not.toContain('Durum')
        expect(options).toContain('Canola')
        expect(options).toContain('Barley')
    })

    it('adding a crop switches to revision 1 and shows a draft card', async () => {
        const user = userEvent.setup()
        renderPage('/crop-plans?client=1&year=2026&revision=2')
        await screen.findByRole('heading', { name: 'Durum' })

        await user.selectOptions(screen.getByLabelText('Add crop'), '2')

        expect(isPressed('1 · Pre-seeding')).toBe(true)
        const card = await cropCard('Canola')
        expect(within(card).getByText('Draft')).toBeTruthy()
        expect(createCropPlan).not.toHaveBeenCalled()       // nothing is written until a field is saved
    })

    it('the draft disappears when the revision changes', async () => {
        const user = userEvent.setup()
        renderPage()
        await screen.findByRole('heading', { name: 'Durum' })

        await user.selectOptions(screen.getByLabelText('Add crop'), '2')
        await cropCard('Canola')
        await user.click(screen.getByRole('button', { name: '2 · Post-seeding' }))

        expect(screen.queryByRole('heading', { name: 'Canola' })).toBeNull()
    })

    it("saving a draft crop's first field writes it in revision 1", async () => {
        const user = userEvent.setup()
        renderPage()
        await screen.findByRole('heading', { name: 'Durum' })

        await user.selectOptions(screen.getByLabelText('Add crop'), '2')
        await openField(user, 'Canola', 'Acres')
        await user.type(valueInput(), '1500')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(createCropPlan).toHaveBeenCalledTimes(1))
        expect(createCropPlan).toHaveBeenCalledWith(expect.objectContaining({
            cropId: 2,
            revisionId: 1,
            categoryKey: 'acres',
            value: 1500,
        }))
    })
})

// ===========================================================================
// Writing a field
// ===========================================================================
describe('Writing a field', () => {
    it('sends the full request for the field, with the memo trimmed', async () => {
        const user = userEvent.setup()
        renderPage()

        await openField(user, 'Durum', 'Acres')
        await user.type(valueInput(), '2500')
        await user.type(memoInput(), '  survey update  ')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(createCropPlan).toHaveBeenCalledTimes(1))
        expect(createCropPlan).toHaveBeenCalledWith({
            clientId: 1,
            forecastYear: 2026,
            cropId: 1,
            revisionId: 1,
            categoryKey: 'acres',
            value: 2500,
            memo: 'survey update',
        })
    })

    it('a blank memo is sent as null', async () => {
        const user = userEvent.setup()
        renderPage()

        await openField(user, 'Durum', 'Acres')
        await user.type(valueInput(), '2500')
        await user.type(memoInput(), '   ')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(createCropPlan).toHaveBeenCalledTimes(1))
        expect(createCropPlan).toHaveBeenCalledWith(expect.objectContaining({ memo: null }))
    })

    it('a zero value is sent as 0, not treated as empty', async () => {
        const user = userEvent.setup()
        renderPage()

        await openField(user, 'Durum', 'Acres')
        await user.type(valueInput(), '0')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(createCropPlan).toHaveBeenCalledTimes(1))
        expect(createCropPlan).toHaveBeenCalledWith(expect.objectContaining({ value: 0 }))
    })

    it('a field saved in revision 2 is written to revision 2', async () => {
        const user = userEvent.setup()
        renderPage('/crop-plans?client=1&year=2026&revision=2')

        await openField(user, 'Durum', 'Acres')
        await user.type(valueInput(), '3000')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(createCropPlan).toHaveBeenCalledTimes(1))
        expect(createCropPlan).toHaveBeenCalledWith(expect.objectContaining({ revisionId: 2, value: 3000 }))
    })

    it.each([
        ['an empty value', ''],
        ['a whitespace value', '   '],
        ['a non-numeric value', 'abc'],
        ['a negative value', '-5'],
    ])('%s is blocked and sends nothing', async (_, value) => {
        const user = userEvent.setup()
        renderPage()

        await openField(user, 'Durum', 'Acres')
        if (value) await user.type(valueInput(), value)
        await user.click(screen.getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Invalid Value')).toBeTruthy()
        expect(createCropPlan).not.toHaveBeenCalled()
    })

    it('a double-click on Save sends exactly one request', async () => {
        const pending = deferred()
        createCropPlan.mockReturnValue(pending.promise)
        const user = userEvent.setup()
        renderPage()

        await openField(user, 'Durum', 'Acres')
        await user.type(valueInput(), '2500')
        const save = screen.getByRole('button', { name: 'Save' })
        await user.click(save)
        await user.click(save)

        expect(createCropPlan).toHaveBeenCalledTimes(1)

        await act(async () => { pending.resolve(planRow()) })
    })

    it('success closes the editor and reloads the plan', async () => {
        const user = userEvent.setup()
        renderPage()

        await openField(user, 'Durum', 'Acres')
        await user.type(valueInput(), '2500')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        await waitFor(() => expect(screen.queryByLabelText(/New Value/)).toBeNull())
        expect(getCropPlan).toHaveBeenCalledTimes(2)
    })

    it('a rejected write returns to the editor with the draft intact', async () => {
        createCropPlan.mockRejectedValue(
            new ApiError('non-retryable', 'INVALID_REFERENCE', 'The crop or revision does not exist.')
        )
        const user = userEvent.setup()
        renderPage()

        await openField(user, 'Durum', 'Acres')
        await user.type(valueInput(), '2500')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Request Rejected')).toBeTruthy()
        expect(screen.getByText('The crop or revision does not exist.')).toBeTruthy()

        await user.click(screen.getByRole('button', { name: 'Close' }))

        expect(valueInput().value).toBe('2500')
    })

    it('"change succeeded, refresh failed" closes the editor so Save cannot run twice', async () => {
        getCropPlan
            .mockResolvedValueOnce(plans[1])                    // initial load
            .mockRejectedValueOnce(new Error('network'))        // refresh after the write
            .mockResolvedValue(plans[1])                        // recovery refresh
        const user = userEvent.setup()
        renderPage()

        await openField(user, 'Durum', 'Acres')
        await user.type(valueInput(), '2500')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Change Succeeded, Refresh Failed')).toBeTruthy()
        expect(screen.queryByLabelText(/New Value/)).toBeNull()

        await user.click(screen.getByRole('button', { name: 'Refresh Crop Plan Data' }))

        expect(await screen.findByRole('heading', { name: 'Durum' })).toBeTruthy()
        expect(createCropPlan).toHaveBeenCalledTimes(1)
    })

    it('an unknown outcome closes the editor after recovery, so the write is not repeated', async () => {
        createCropPlan.mockRejectedValue(new TypeError('Failed to fetch'))    // not an ApiError
        const user = userEvent.setup()
        renderPage()

        await openField(user, 'Durum', 'Acres')
        await user.type(valueInput(), '2500')
        await user.click(screen.getByRole('button', { name: 'Save' }))

        expect(await screen.findByText('Operation Outcome Unknown')).toBeTruthy()
        await user.click(screen.getByRole('button', { name: 'Refresh Crop Plan Data' }))

        await waitFor(() => expect(screen.queryByLabelText(/New Value/)).toBeNull())
        expect(getCropPlan).toHaveBeenCalledTimes(2)
        expect(createCropPlan).toHaveBeenCalledTimes(1)
    })
})