// features/debt-schedule/DebtSchedule.interaction.test.jsx
//
// Interaction tests for the Debt Schedule page (Vitest + React Testing Library).
// The API modules are mocked at the import boundary, so no backend is needed.
// They guard the behaviour as built on 2026-12-23.
//
// ADAPT before running:
//   - Assumes @testing-library/react, @testing-library/user-event and
//     @testing-library/jest-dom (toBeEnabled, toHaveValue, …) are set up, as in Lab 09.
//   - Assumes ErrorDialog renders its title, its message and one button labelled actionLabel.
//   - jsdom has no <dialog> modal support; a minimal polyfill is installed below
//     only if it is missing. Remove it if your setup file already provides one.

import "@testing-library/jest-dom/vitest"

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within, waitFor, cleanup} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, createMemoryRouter, RouterProvider } from "react-router"

import { formatValue } from "../helpers.js"

import Overview from "./Overview.jsx"
import { ApiError, unknownMutationOutcome } from "../../ApiError.js"
import { UNKNOWN_ERROR } from "../errors_objs.js"
import { getDebtSchedule, postDebtSchedule, patchDebtSchedule, deleteDebtSchedule } from "./debtScheduleApi.js"
import { getClients } from "../clients/clientApi.js"
import { getForecastYears } from "../forecast-years/forecastYearsApi.js"
import { getSources } from "../sources/sourcesApi.js"

vi.mock("./debtScheduleApi.js", () => ({
    getDebtSchedule: vi.fn(),
    postDebtSchedule: vi.fn(),
    patchDebtSchedule: vi.fn(),
    deleteDebtSchedule: vi.fn(),
}))
vi.mock("../clients/clientApi.js", () => ({ getClients: vi.fn() }))
vi.mock("../forecast-years/forecastYearsApi.js", () => ({ getForecastYears: vi.fn() }))
vi.mock("../sources/sourcesApi.js", () => ({ getSources: vi.fn() }))

// Success dialog closes immediately, so tests don't wait out the real duration
vi.mock("../config.js", async (importOriginal) => ({
    ...(await importOriginal()),
    DEFAULT_SUCCESS_DURATION: 0,
}))


// --- jsdom <dialog> polyfill -------------------------------------------------

beforeAll(() => {
    if (!HTMLDialogElement.prototype.showModal) {
        HTMLDialogElement.prototype.showModal = function () {
            this.open = true
        }
        HTMLDialogElement.prototype.close = function () {
            if (!this.open) return
            this.open = false
            this.dispatchEvent(new Event("close"))
        }
    }
})


// --- fixtures ----------------------------------------------------------------

const CLIENTS = [{ id: 1, name: "Farm A", fiscal_year_end: 10 }]
const FORECAST_YEARS = [{ forecast_year: 2027 }, { forecast_year: 2028 }]
const SOURCES = [
    { id: 27, name: "Interest on loans and leases", config_source_id: 4 },   // reserved
    { id: 42, name: "Capital lease payments", config_source_id: 4 },
    { id: 43, name: "Equipment debt", config_source_id: 4 },
    { id: 44, name: "Land and building debt", config_source_id: 4 },
    { id: 5, name: "Fuel", config_source_id: 3 },                            // not debt
]

const COMBINE = {
    loan_id: 7,
    source_id: 43,
    loan_name: "Combine loan",
    memo: "John Deere combine",
    principal_outstanding: 250000,
    interest_rate: 5.5,
    interest_included: true,
    payments: { "3": 15000, "9": 15000 },
}

const GRAIN_CART = {
    loan_id: 5,
    source_id: 43,
    loan_name: "Grain cart",
    memo: null,
    principal_outstanding: 85000,
    interest_rate: 5,
    interest_included: false,
    payments: { "1": 2500 },
}

// Backend order: principal descending, then loan_id descending
const DATASET_2027 = {
    client_id: 1,
    forecast_year: 2027,
    loans: [COMBINE, GRAIN_CART],
    summary: { total_scheduled_payments: 32500, unaccounted_interest: 4250 },
}

const DATASET_2028 = {
    client_id: 1,
    forecast_year: 2028,
    loans: [{ ...GRAIN_CART, loan_id: 11, loan_name: "Planter loan" }],
    summary: { total_scheduled_payments: 2500, unaccounted_interest: 4250 },
}

function deferred() {
    let resolve
    let reject
    const promise = new Promise((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
}


// --- helpers -----------------------------------------------------------------

function renderPage(url = "/debt-schedule?client=1&year=2027") {
    return render(
        <MemoryRouter initialEntries={[url]}>
            <Overview />
        </MemoryRouter>
    )
}

const loanDialog = () => document.querySelector("dialog.loan-dialog[open]")
const deleteDialog = () => document.querySelector("dialog.dialog--danger[open]")
const group = (title) => screen.getByText(title).closest("details")
const card = (loanName) => screen.getByText(loanName).closest("article")
const addButton = () => screen.getByRole("button", { name: "+ Add loan" })

async function waitUntilIdle() {
    await waitFor(() => expect(addButton()).toBeEnabled())
}

async function renderLoaded() {
    renderPage()
    await screen.findByText("Combine loan")
    await waitUntilIdle()
}

async function openAddDialog(user) {
    await user.click(addButton())
    return within(loanDialog())
}

async function fillValidNewLoan(user, d, { withSource = true } = {}) {
    if (withSource) await user.selectOptions(d.getByLabelText("Source"), "44")
    await user.type(d.getByLabelText("Loan name"), "Quonset")
    await user.type(d.getByLabelText("Principal outstanding ($)"), "40000")
    await user.type(d.getByLabelText("Annual interest rate (%)"), "4.25")
    await user.clear(d.getByLabelText("Nov 2026"))
    await user.type(d.getByLabelText("Nov 2026"), "1000")
    await user.clear(d.getByLabelText("Mar 2027"))
    await user.type(d.getByLabelText("Mar 2027"), "2500.50")
}


beforeEach(() => {
    getClients.mockResolvedValue(CLIENTS)
    getForecastYears.mockResolvedValue(FORECAST_YEARS)
    getSources.mockResolvedValue(SOURCES)
    getDebtSchedule.mockImplementation(({ forecast_year }) =>
        Promise.resolve(forecast_year === 2028 ? DATASET_2028 : DATASET_2027)
    )
})

afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    vi.restoreAllMocks()
})


// --- loading -----------------------------------------------------------------

describe("loading", () => {
    it("sends no Retrieve until both client and year are selected", async () => {
        renderPage("/debt-schedule?client=1")

        await screen.findByText("Select a client and a forecast year to see its Debt Schedule inputs.")
        expect(getDebtSchedule).not.toHaveBeenCalled()
    })

    it("loads the selected scope once and shows the fiscal period and summary", async () => {
        await renderLoaded()
        const summary = document.querySelector(".debt-summary")

        expect(getDebtSchedule).toHaveBeenCalledTimes(1)
        expect(getDebtSchedule).toHaveBeenCalledWith({ client_id: 1, forecast_year: 2027 })
        expect(screen.getByText(/Fiscal period: Nov 2026 – Oct 2027/)).toBeInTheDocument()
        expect(summary.textContent).toContain(formatValue(32500))
        expect(summary.textContent).toContain(formatValue(4250))
        expect(screen.getByText("Allocated evenly across the 12 months of the forecast year.")).toBeInTheDocument()
    })

    it("shows the three loan sources as groups, in catalog order, with counts and empty placeholders", async () => {
        await renderLoaded()

        const titles = [...document.querySelectorAll(".debt-group__title")].map(el => el.textContent)
        expect(titles).toEqual(["Capital lease payments", "Equipment debt", "Land and building debt"])

        expect(within(group("Equipment debt")).getByText("2 loans")).toBeInTheDocument()
        expect(within(group("Capital lease payments")).getByText("No loans")).toBeInTheDocument()
        expect(within(group("Land and building debt")).getByText("No loans")).toBeInTheDocument()
        expect(screen.queryByText("Interest on loans and leases")).not.toBeInTheDocument()
        expect(screen.queryByText("Fuel")).not.toBeInTheDocument()
    })

    it("starts with every group expanded", async () => {
        await renderLoaded()

        for (const details of document.querySelectorAll("details.debt-group")) {
            expect(details.open).toBe(true)
        }
    })

    it("shows the load error and no loans or summary when Retrieve fails", async () => {
        getDebtSchedule.mockRejectedValue(new ApiError("refresh", "REFRESH_ERROR", "failed"))

        renderPage()

        await screen.findByText("Debt Schedule Failed to Load")
        expect(screen.queryByText("Combine loan")).not.toBeInTheDocument()
        expect(document.querySelector(".debt-summary")).toBeNull()
    })

    it("ignores a slow response for a scope that is no longer selected", async () => {
        const slow2027 = deferred()
        getDebtSchedule.mockImplementation(({ forecast_year }) =>
            forecast_year === 2027 ? slow2027.promise : Promise.resolve(DATASET_2028)
        )
        const user = userEvent.setup()
        renderPage()

        await user.selectOptions(await screen.findByLabelText("Forecast year"), "2028")
        await screen.findByText("Planter loan")

        slow2027.resolve(DATASET_2027)
        await waitUntilIdle()

        expect(screen.getByText("Planter loan")).toBeInTheDocument()
        expect(screen.queryByText("Combine loan")).not.toBeInTheDocument()
    })
})


// --- loan cards --------------------------------------------------------------

describe("loan cards", () => {
    it("keeps the backend order within a group", async () => {
        await renderLoaded()

        const names = [...group("Equipment debt").querySelectorAll(".loan-card__name")].map(el => el.textContent)
        expect(names).toEqual(["Combine loan", "Grain cart"])
    })

    it("shows name, memo only when present, and formatted facts", async () => {
        await renderLoaded()

        const combine = within(card("Combine loan"))
        expect(combine.getByText("John Deere combine")).toBeInTheDocument()
        expect(combine.getByText("$250,000.00")).toBeInTheDocument()
        expect(combine.getByText("Yes")).toBeInTheDocument()
        expect(combine.getByText("5.50%")).toBeInTheDocument()

        expect(card("Grain cart").querySelector(".loan-card__memo")).toBeNull()
        expect(within(card("Grain cart")).getByText("No")).toBeInTheDocument()
    })

    it("shows twelve months in fiscal order and highlights only paid months", async () => {
        await renderLoaded()

        const tiles = [...card("Combine loan").querySelectorAll(".month-tile")]
        const labels = tiles.map(t => t.querySelector(".month-tile__label").textContent)
        expect(labels).toEqual([
            "Nov 2026", "Dec 2026", "Jan 2027", "Feb 2027", "Mar 2027", "Apr 2027",
            "May 2027", "Jun 2027", "Jul 2027", "Aug 2027", "Sep 2027", "Oct 2027",
        ])

        const paid = tiles.filter(t => t.classList.contains("month-tile--paid"))
        expect(paid.map(t => t.querySelector(".month-tile__label").textContent)).toEqual(["Mar 2027", "Sep 2027"])
        expect(within(paid[0]).getByText("$15,000.00")).toBeInTheDocument()
    })
})


// --- add loan ----------------------------------------------------------------

describe("add loan", () => {
    it("opens empty, with no source selected, interest included Yes, and only the three loan sources", async () => {
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)

        expect(d.getByText("Add loan", { selector: "h3" })).toBeInTheDocument()
        expect(d.getByLabelText("Source")).toHaveValue("")
        expect(d.getByLabelText("Loan name")).toHaveValue("")
        expect(d.getByLabelText("Yes")).toBeChecked()

        const options = [...d.getByLabelText("Source").querySelectorAll("option:not([disabled])")].map(o => o.textContent)
        expect(options).toEqual(["Capital lease payments", "Equipment debt", "Land and building debt"])
    })

    it("sends the full loan with zero months left out, then shows the returned dataset without reloading", async () => {
        const returned = {
            ...DATASET_2027,
            loans: [...DATASET_2027.loans, {
                loan_id: 20, source_id: 44, loan_name: "Quonset", memo: null,
                principal_outstanding: 40000, interest_rate: 4.25, interest_included: true,
                payments: { "11": 1000, "3": 2500.5 },
            }],
        }
        postDebtSchedule.mockResolvedValue(returned)
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d)
        await user.click(d.getByRole("button", { name: "Add loan" }))

        expect(postDebtSchedule).toHaveBeenCalledTimes(1)
        expect(postDebtSchedule).toHaveBeenCalledWith({
            client_id: 1,
            forecast_year: 2027,
            source_id: 44,
            loan_name: "Quonset",
            memo: null,
            principal_outstanding: 40000,
            interest_rate: 4.25,
            interest_included: true,
            month_ids: [11, 3],
            amounts: [1000, 2500.5],
        })

        await screen.findByText("Quonset")
        await waitUntilIdle()
        expect(loanDialog()).toBeNull()
        expect(getDebtSchedule).toHaveBeenCalledTimes(1)
    })

    it("accepts an interest rate of 0", async () => {
        postDebtSchedule.mockResolvedValue(DATASET_2027)
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d)
        await user.clear(d.getByLabelText("Annual interest rate (%)"))
        await user.type(d.getByLabelText("Annual interest rate (%)"), "0")
        await user.click(d.getByRole("button", { name: "Add loan" }))

        expect(postDebtSchedule).toHaveBeenCalledWith(expect.objectContaining({ interest_rate: 0 }))
    })

    it.each([
        ["no source", null, "Missing Source"],
        ["blank name", async (user, d) => {
            await user.clear(d.getByLabelText("Loan name"))
            await user.type(d.getByLabelText("Loan name"), "   ")
        }, "Invalid Loan Name"],
        ["principal with three decimals", async (user, d) => {
            await user.clear(d.getByLabelText("Principal outstanding ($)"))
            await user.type(d.getByLabelText("Principal outstanding ($)"), "1000.125")
        }, "Invalid Principal Outstanding"],
        ["rate above 100", async (user, d) => {
            await user.clear(d.getByLabelText("Annual interest rate (%)"))
            await user.type(d.getByLabelText("Annual interest rate (%)"), "101")
        }, "Invalid Interest Rate"],
        ["non-numeric payment", async (user, d) => {
            await user.clear(d.getByLabelText("Jan 2027"))
            await user.type(d.getByLabelText("Jan 2027"), "abc")
        }, "Invalid Payment"],
        ["payment with three decimals", async (user, d) => {
            await user.clear(d.getByLabelText("Jan 2027"))
            await user.type(d.getByLabelText("Jan 2027"), "12.345")
        }, "Invalid Payment"],
        ["interest included with no payments", async (user, d) => {
            await user.clear(d.getByLabelText("Nov 2026"))
            await user.clear(d.getByLabelText("Mar 2027"))
        }, "Non Impact Loan"],
    ])("rejects %s before sending, then returns to the draft", async (_label, breakDraft, title) => {
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d, { withSource: breakDraft !== null })
        if (breakDraft) await breakDraft(user, d)
        await user.click(d.getByRole("button", { name: "Add loan" }))

        await screen.findByText(title)
        expect(postDebtSchedule).not.toHaveBeenCalled()

        await user.click(screen.getByRole("button", { name: "Close" }))
        await waitFor(() => expect(screen.queryByText(title)).not.toBeInTheDocument())
        expect(loanDialog()).not.toBeNull()
        expect(within(loanDialog()).getByLabelText("Principal outstanding ($)")).not.toHaveValue("")
    })

    it("allows a loan with no payments when interest is not included", async () => {
        postDebtSchedule.mockResolvedValue(DATASET_2027)
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d)
        await user.clear(d.getByLabelText("Nov 2026"))
        await user.clear(d.getByLabelText("Mar 2027"))
        await user.click(d.getByLabelText("No"))
        await user.click(d.getByRole("button", { name: "Add loan" }))

        expect(postDebtSchedule).toHaveBeenCalledWith(expect.objectContaining({
            interest_included: false, month_ids: [], amounts: [],
        }))
    })

    it("keeps the dialog and draft after a backend rejection", async () => {
        postDebtSchedule.mockRejectedValue(new ApiError("non-retryable", "INVALID_VALUE", "Backend says no."))
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d)
        await user.click(d.getByRole("button", { name: "Add loan" }))

        await screen.findByText("Request Failed")
        expect(screen.getByText("Backend says no.")).toBeInTheDocument()

        await user.click(screen.getByRole("button", { name: "Close" }))
        await waitFor(() => expect(screen.queryByText("Request Failed")).not.toBeInTheDocument())
        expect(within(loanDialog()).getByLabelText("Loan name")).toHaveValue("Quonset")
    })

    it("shows the unknown-error dialog when the write fails without an ApiError", async () => {
        postDebtSchedule.mockRejectedValue(new TypeError("boom"))
        vi.spyOn(console, "error").mockImplementation(() => {})
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d)
        await user.click(d.getByRole("button", { name: "Add loan" }))

        await waitFor(() => expect(document.querySelectorAll("dialog[open]").length).toBeGreaterThan(1))
        expect(postDebtSchedule).toHaveBeenCalledTimes(1)
    })

    it("sends one request while a save is in flight", async () => {
        const pending = deferred()
        postDebtSchedule.mockReturnValue(pending.promise)
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d)
        const save = d.getByRole("button", { name: "Add loan" })
        await user.click(save)
        await user.click(save)

        expect(postDebtSchedule).toHaveBeenCalledTimes(1)
        expect(save).toBeDisabled()

        pending.resolve(DATASET_2027)
        await waitUntilIdle()
    })

    it("cancel closes the dialog without a request", async () => {
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await user.type(d.getByLabelText("Loan name"), "Draft only")
        await user.click(d.getByRole("button", { name: "Cancel" }))

        expect(loanDialog()).toBeNull()
        expect(postDebtSchedule).not.toHaveBeenCalled()
    })
})


// --- edit loan ---------------------------------------------------------------

describe("edit loan", () => {
    it("opens with the committed values", async () => {
        const user = userEvent.setup()
        await renderLoaded()

        await user.click(within(card("Combine loan")).getByRole("button", { name: "Edit Combine loan" }))
        const d = within(loanDialog())

        expect(d.getByText("Edit loan", { selector: "h3" })).toBeInTheDocument()
        expect(d.getByLabelText("Source")).toHaveValue("43")
        expect(d.getByLabelText("Loan name")).toHaveValue("Combine loan")
        expect(d.getByLabelText("Memo (optional)")).toHaveValue("John Deere combine")
        expect(d.getByLabelText("Principal outstanding ($)")).toHaveValue("250000")
        expect(d.getByLabelText("Annual interest rate (%)")).toHaveValue("5.5")
        expect(d.getByLabelText("Yes")).toBeChecked()
        expect(d.getByLabelText("Mar 2027")).toHaveValue("15000")
        expect(d.getByLabelText("Sep 2027")).toHaveValue("15000")
        expect(d.getByLabelText("Nov 2026")).toHaveValue("0")
    })

    it("sends the full replacement state, including a changed source and a cleared memo", async () => {
        const moved = { ...COMBINE, source_id: 44, memo: null, payments: { "3": 15000 } }
        patchDebtSchedule.mockResolvedValue({ ...DATASET_2027, loans: [moved, GRAIN_CART] })
        const user = userEvent.setup()
        await renderLoaded()

        await user.click(within(card("Combine loan")).getByRole("button", { name: "Edit Combine loan" }))
        const d = within(loanDialog())
        await user.selectOptions(d.getByLabelText("Source"), "44")
        await user.clear(d.getByLabelText("Memo (optional)"))
        await user.clear(d.getByLabelText("Sep 2027"))
        await user.click(d.getByRole("button", { name: "Save changes" }))

        expect(patchDebtSchedule).toHaveBeenCalledWith({
            client_id: 1,
            forecast_year: 2027,
            loan_id: 7,
            source_id: 44,
            loan_name: "Combine loan",
            memo: null,
            principal_outstanding: 250000,
            interest_rate: 5.5,
            interest_included: true,
            month_ids: [3],
            amounts: [15000],
        })

        await waitUntilIdle()
        expect(within(group("Land and building debt")).getByText("Combine loan")).toBeInTheDocument()
        expect(within(group("Equipment debt")).getByText("1 loans")).toBeInTheDocument()
        expect(getDebtSchedule).toHaveBeenCalledTimes(1)
    })

    it("keeps a collapsed group collapsed after a save", async () => {
        patchDebtSchedule.mockResolvedValue(DATASET_2027)
        const user = userEvent.setup()
        await renderLoaded()

        group("Land and building debt").open = false   // what clicking the header does

        await user.click(within(card("Combine loan")).getByRole("button", { name: "Edit Combine loan" }))
        await user.click(within(loanDialog()).getByRole("button", { name: "Save changes" }))
        await waitUntilIdle()

        expect(group("Land and building debt").open).toBe(false)
        expect(group("Equipment debt").open).toBe(true)
    })

    it("closes and reloads when the loan no longer exists", async () => {
        patchDebtSchedule.mockRejectedValue(new ApiError("non-retryable", "NOT_FOUND", "Gone."))
        const user = userEvent.setup()
        await renderLoaded()

        await user.click(within(card("Combine loan")).getByRole("button", { name: "Edit Combine loan" }))
        await user.click(within(loanDialog()).getByRole("button", { name: "Save changes" }))

        await screen.findByText("Loan Not Found")
        await user.click(screen.getByRole("button", { name: "Refresh Debt Schedule" }))

        await waitUntilIdle()
        expect(getDebtSchedule).toHaveBeenCalledTimes(2)
        expect(loanDialog()).toBeNull()
    })
})


// --- delete loan -------------------------------------------------------------

describe("delete loan", () => {
    it("asks for confirmation and sends nothing on cancel", async () => {
        const user = userEvent.setup()
        await renderLoaded()

        await user.click(within(card("Grain cart")).getByRole("button", { name: "Delete Grain cart" }))
        const d = within(deleteDialog())
        expect(d.getByText("Delete Loan?")).toBeInTheDocument()
        expect(d.getByText(/Grain cart/)).toBeInTheDocument()

        await user.click(d.getByRole("button", { name: "Cancel" }))

        expect(deleteDialog()).toBeNull()
        expect(deleteDebtSchedule).not.toHaveBeenCalled()
    })

    it("deletes on confirm, shows the returned dataset and keeps the selected scope", async () => {
        deleteDebtSchedule.mockResolvedValue({
            ...DATASET_2027,
            loans: [COMBINE],
            summary: { total_scheduled_payments: 30000, unaccounted_interest: 0 },
        })
        const user = userEvent.setup()
        await renderLoaded()

        await user.click(within(card("Grain cart")).getByRole("button", { name: "Delete Grain cart" }))
        await user.click(within(deleteDialog()).getByRole("button", { name: "Delete" }))

        expect(deleteDebtSchedule).toHaveBeenCalledWith({ client_id: 1, forecast_year: 2027, loan_id: 5 })

        await waitUntilIdle()
        expect(screen.queryByText("Grain cart")).not.toBeInTheDocument()
        expect(screen.getByText("Combine loan")).toBeInTheDocument()
        // regression: the confirmation form must not navigate and drop the URL scope
        expect(screen.getByLabelText("Client")).toHaveValue("1")
        expect(screen.getByLabelText("Forecast year")).toHaveValue("2027")
        expect(getDebtSchedule).toHaveBeenCalledTimes(1)
    })

    it("closes and reloads when the loan is already gone", async () => {
        deleteDebtSchedule.mockRejectedValue(new ApiError("non-retryable", "NOT_FOUND", "Gone."))
        const user = userEvent.setup()
        await renderLoaded()

        await user.click(within(card("Grain cart")).getByRole("button", { name: "Delete Grain cart" }))
        await user.click(within(deleteDialog()).getByRole("button", { name: "Delete" }))

        await screen.findByText("Loan Not Found")
        await user.click(screen.getByRole("button", { name: "Refresh Debt Schedule" }))

        await waitUntilIdle()
        expect(deleteDialog()).toBeNull()
        expect(getDebtSchedule).toHaveBeenCalledTimes(2)
    })
})


// --- failure recovery and context safety --------------------------------------

describe("failure recovery and context safety", () => {
    it("unknown mutation outcome: refreshes from the backend, dismisses the draft and never retries the write", async () => {
        // precondition: the shared unknown-error object recovers by refreshing
        expect(UNKNOWN_ERROR.recovery).toBe("refresh")

        postDebtSchedule.mockRejectedValue(unknownMutationOutcome())
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d)
        await user.click(d.getByRole("button", { name: "Add loan" }))

        await screen.findByText(UNKNOWN_ERROR.title)
        await user.click(screen.getByRole("button", { name: "Refresh Debt Schedule" }))

        await waitUntilIdle()
        expect(getDebtSchedule).toHaveBeenCalledTimes(2)        // authoritative reload
        expect(loanDialog()).toBeNull()                          // draft dismissed
        expect(postDebtSchedule).toHaveBeenCalledTimes(1)        // no automatic retry
    })

    it("refresh-type mutation error: classified as 'completed, refresh failed' and recovered by a successful GET", async () => {
        const afterWrite = {
            ...DATASET_2027,
            loans: [...DATASET_2027.loans, { ...GRAIN_CART, loan_id: 21, loan_name: "Quonset" }],
        }
        postDebtSchedule.mockRejectedValue(new ApiError("refresh", "REFRESH_ERROR", "Returned data was malformed."))
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d)
        await user.click(d.getByRole("button", { name: "Add loan" }))

        await screen.findByText("Request Completed; Refresh Failed")
        expect(screen.getByText("Returned data was malformed.")).toBeInTheDocument()

        getDebtSchedule.mockResolvedValue(afterWrite)
        await user.click(screen.getByRole("button", { name: "Refresh Debt Schedule" }))

        await screen.findByText("Quonset")
        await waitUntilIdle()
        expect(getDebtSchedule).toHaveBeenCalledTimes(2)
        expect(loanDialog()).toBeNull()
        expect(postDebtSchedule).toHaveBeenCalledTimes(1)
    })

    it("ignores a mutation response for a different client or forecast year", async () => {
        postDebtSchedule.mockResolvedValue(DATASET_2028)       // wrong forecast_year for the page
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d)
        await user.click(d.getByRole("button", { name: "Add loan" }))

        await waitUntilIdle()
        expect(screen.queryByText("Planter loan")).not.toBeInTheDocument()
        expect(screen.getByText("Combine loan")).toBeInTheDocument()
        expect(document.querySelector(".debt-summary").textContent).toContain(formatValue(32500))
    })

    it("a pending mutation cannot overwrite a scope selected by browser navigation", async () => {
        const pending = deferred()
        postDebtSchedule.mockReturnValue(pending.promise)
        const router = createMemoryRouter(
            [{ path: "/debt-schedule", element: <Overview /> }],
            { initialEntries: ["/debt-schedule?client=1&year=2027"] }
        )
        const user = userEvent.setup()
        render(<RouterProvider router={router} />)
        await screen.findByText("Combine loan")
        await waitUntilIdle()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d)
        await user.click(d.getByRole("button", { name: "Add loan" }))

        // browser navigation (back/forward or a pasted link) while the POST is in flight
        await router.navigate("/debt-schedule?client=1&year=2028")
        await screen.findByText("Planter loan")

        // the old scope's response arrives last
        pending.resolve({
            ...DATASET_2027,
            loans: [...DATASET_2027.loans, { ...GRAIN_CART, loan_id: 21, loan_name: "Quonset" }],
        })

        await waitFor(() => expect(screen.getByLabelText("Forecast year")).toHaveValue("2028"))
        await waitFor(() => expect(document.querySelector("dialog.dialog--success[open]")).toBeNull())
        expect(screen.getByText("Planter loan")).toBeInTheDocument()
        expect(screen.queryByText("Quonset")).not.toBeInTheDocument()
        expect(screen.queryByText("Combine loan")).not.toBeInTheDocument()
    })

    it("recovers from a catalog initialization failure by re-initializing", async () => {
        getClients
            .mockRejectedValueOnce(new ApiError("refresh", "REFRESH_ERROR", "catalog down"))
            .mockResolvedValue(CLIENTS)
        const user = userEvent.setup()
        renderPage()

        await screen.findByText("Debt Schedule System Failed to Initialize")
        expect(getDebtSchedule).not.toHaveBeenCalled()

        await user.click(screen.getByRole("button", { name: "re-initialize" }))

        await screen.findByText("Combine loan")
        expect(getClients).toHaveBeenCalledTimes(2)
        expect(getDebtSchedule).toHaveBeenCalledTimes(1)
    })

    it("blocks Escape while a mutation is pending, and allows it again afterwards", async () => {
        const pending = deferred()
        postDebtSchedule.mockReturnValue(pending.promise)
        const user = userEvent.setup()
        await renderLoaded()

        const d = await openAddDialog(user)
        await fillValidNewLoan(user, d)

        // idle: Escape is left alone
        const idleEscape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
        loanDialog().dispatchEvent(idleEscape)
        expect(idleEscape.defaultPrevented).toBe(false)

        await user.click(d.getByRole("button", { name: "Add loan" }))

        // pending: Escape is cancelled before the dialog can act on it
        const busyEscape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
        loanDialog().dispatchEvent(busyEscape)
        expect(busyEscape.defaultPrevented).toBe(true)
        expect(loanDialog()).not.toBeNull()

        pending.resolve(DATASET_2027)
        await waitUntilIdle()

        const afterEscape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
        document.body.dispatchEvent(afterEscape)
        expect(afterEscape.defaultPrevented).toBe(false)
    })
})