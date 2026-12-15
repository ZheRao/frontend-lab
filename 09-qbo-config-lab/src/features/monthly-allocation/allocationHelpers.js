// features/monthly-allocation/allocationHelpers.js
//
// Pure allocation helpers shared by QBO allocation and crop allocation.
// Moved here from features/qbo-config/helpers.js (unchanged), plus a few
// display helpers the crop dialogs need. Update the QBO imports to point here.

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const ALLOCATION_EPSILON = 0.01   // percentage points


// returns 'even' | 'spread' | 'manual'
// Rules:
//   1. ignore 0% rows (a missing month and a 0% month mean the same thing)
//   2. the remaining values are equal (within ε) AND total 100 (within ε)
//        → 12 months: 'even', fewer: 'spread'
//   3. anything else, including no rows at all: 'manual'
// The total check never blocks a save: it only decides which tab opens,
// so opening and saving can never rewrite a schedule the user didn't touch.
export function allocationModeClassifier(data) {
    const percs = (data ?? []).map(row => row.perc).filter(perc => perc !== 0)
    if (percs.length === 0) return 'manual'

    const total = percs.reduce((sum, perc) => sum + perc, 0)
    const allEqual = Math.max(...percs) - Math.min(...percs) <= ALLOCATION_EPSILON
    const fullyAllocated = Math.abs(total - 100) <= ALLOCATION_EPSILON

    if (!allEqual || !fullyAllocated) return 'manual'
    return percs.length === 12 ? 'even' : 'spread'
}


// The edit dialog's starting draft.
// Each mode keeps its own draft, so switching tabs never destroys work:
//   - even:   no inputs, nothing to store
//   - spread: 12 booleans, one per month
//   - manual: 12 strings, exactly what the user typed ('' = blank)
// A tab is pre-filled only when the stored schedule classifies as its mode.
export function initialAllocationDraft(rows) {
    const mode = allocationModeClassifier(rows)
    const percByMonth = new Map(
        (rows ?? []).filter(row => row.perc !== 0).map(row => [row.month_id, row.perc])
    )
    return {
        mode,
        spread: MONTHS.map((_, i) => mode === 'spread' && percByMonth.has(i + 1)),
        manual: MONTHS.map((_, i) =>
            mode === 'manual' && percByMonth.has(i + 1) ? String(percByMonth.get(i + 1)) : ''
        ),
    }
}

// Sum of the manual inputs that parse as numbers (blank and invalid count as 0),
// for the running total only. Validation happens in buildAllocationPayload.
export function manualTotal(manual) {
    return manual.reduce((sum, text) => {
        const n = Number(text.trim())
        return text.trim() !== '' && Number.isFinite(n) ? sum + n : sum
    }, 0)
}

// 'under' | 'complete' | 'over'
export function allocationStatus(total) {
    if (total < 100 - ALLOCATION_EPSILON) return 'under'
    if (total > 100 + ALLOCATION_EPSILON) return 'over'
    return 'complete'
}

// Turns the draft into the PUT body, or explains why it can't.
// Returns { month_ids, percs } or { error }.
// Only non-zero months are sent; percentages keep full precision.
export function buildAllocationPayload(draft) {
    if (draft.mode === 'even') {
        return {
            month_ids: MONTHS.map((_, i) => i + 1),
            percs: MONTHS.map(() => 100 / 12),
        }
    }

    if (draft.mode === 'spread') {
        const month_ids = draft.spread.flatMap((on, i) => (on ? [i + 1] : []))
        if (month_ids.length === 0) return { error: 'Select at least one month.' }
        return { month_ids, percs: month_ids.map(() => 100 / month_ids.length) }
    }

    if (draft.mode === 'manual') {
        const month_ids = []
        const percs = []
        for (let i = 0; i < 12; i++) {
            const text = draft.manual[i].trim()
            if (text === '') continue                       // blank = 0, not sent
            const n = Number(text)
            if (!Number.isFinite(n)) return { error: `${MONTHS[i]}: the percentage must be a number.` }
            if (n < 0 || n > 100) return { error: `${MONTHS[i]}: the percentage must be between 0 and 100.` }
            if (n !== 0) {
                month_ids.push(i + 1)
                percs.push(n)
            }
        }
        if (month_ids.length === 0) return { error: 'Enter a non-zero percentage for at least one month.' }
        return { month_ids, percs }
    }

    return { error: `Unknown allocation mode: ${draft.mode}` }
}


// ---------- display helpers (crop allocation) ----------

// Two decimals for display only; payloads keep full precision.
export const formatPercent = (perc) => `${perc.toFixed(2)}%`

// rows → Map(source_id → rows). Sources with no rows are simply absent.
export function groupRowsBySource(rows) {
    const bySource = new Map()
    for (const row of rows ?? []) {
        if (!bySource.has(row.source_id)) bySource.set(row.source_id, [])
        bySource.get(row.source_id).push(row)
    }
    return bySource
}

// Stored rows → 12 percentages, Jan..Dec. Months with no row are 0.
export function monthlyPercs(rows) {
    const percs = MONTHS.map(() => 0)
    for (const row of rows ?? []) percs[row.month_id - 1] = row.perc
    return percs
}

// The draft as 12 percentages, Jan..Dec, for the edit grid and its total.
// Manual inputs that are blank or not a number show as 0; Save still rejects the latter.
export function draftMonthlyPercs(draft) {
    if (draft.mode === 'even') return MONTHS.map(() => 100 / 12)

    if (draft.mode === 'spread') {
        const selected = draft.spread.filter(Boolean).length
        return draft.spread.map(on => (on ? 100 / selected : 0))
    }

    return draft.manual.map(text => {
        const n = Number(text.trim())
        return text.trim() !== '' && Number.isFinite(n) ? n : 0
    })
}