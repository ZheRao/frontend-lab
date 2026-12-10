// features/qbo-config/helpers.js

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

export function organize_sources_under_category(sources) {
    const organized_sources = {}
    for (const source of sources) {
        if (organized_sources[source.cash_flow_category_id] === undefined) {
            organized_sources[source.cash_flow_category_id] = []
        }
        organized_sources[source.cash_flow_category_id].push(source.id)
    }
    return organized_sources
}

/* 
resolved data needs to be
{
    category_id1: {
        source1: {
            actuals: {
                id, value, memo, modified_by, modified_at,
                history: [{id, value, memo, modified_by, modified_at}, ...]
            },
            configs: {  // for the raw data, ordered by revision_order, then by id, passed in only current revision unless inherited
                id, revision_id, perc_change, current_value, memo, modified_by, modified_at,
                projected_value,
                is_inherited: record_revision_order !== current_revision_order,
                method: 'derived' | 'fixed'
                history: [{id, ..., projected_value, is_inherited, method}, ...]
            }
        }
    }
}
*/

export function resolve_actuals({ actuals, sources_keyed }) {
    /* 
    resolved data needs to be
    {
        category_id1: {
            source1: {
                actuals: {
                    id, value, memo, modified_by, modified_at,
                    history: [{id, value, memo, modified_by, modified_at}, ...]
                }
            }
        }
    }
    */
    if (actuals.length === 0) return {} // safeguard against empty raw actual data
    const resolved_data = {}
    // sort actuals by id
    const actuals_sorted = [...actuals].sort((a, b) => b.id - a.id)
    for (const full_data of actuals_sorted) {
        const { client_id, fiscal_year, source_id, ...data } = full_data
        const category_id = sources_keyed[source_id].cash_flow_category_id
        if (resolved_data[category_id] === undefined) {
            resolved_data[category_id] = {}
        }
        if (resolved_data[category_id][source_id] === undefined) {
            resolved_data[category_id][source_id] = {}
        }
        // actual rows are sorted DESC by id, if a category+source+actual is empty, the first record fill the category as the lastest record
        // other rows would be pushed to the category's history, also in descending order
        if (resolved_data[category_id][source_id]["actuals"] === undefined) {
            resolved_data[category_id][source_id]["actuals"] = data 
            resolved_data[category_id][source_id]["actuals"]["history"] = []
            const { history, ...data_subset } = data 
            resolved_data[category_id][source_id]["actuals"]["history"].push(data_subset)
        } else {
            resolved_data[category_id][source_id]["actuals"]["history"].push(data)
        }
    }
    return resolved_data
}

export function resolve_configs({ configs, resolved_actuals, target_revision, revisions_keyed_by_id, sources_keyed }) {
    /* 
    resolved data needs to be
    {
        category_id1: {
            source1: {
                ...resolved_actuals,
    
                configs: {  // for the raw data, ordered by revision_order, then by id, passed in only current revision unless inherited
                    id, revision_id, perc_change, current_value, memo, modified_by, modified_at,
                    projected_value,
                    is_inherited: record_revision_order !== current_revision_order,
                    method: 'derived' | 'fixed'
                    history: [{id, ..., projected_value, is_inherited, method}, ...]
                }
            }
        }
    }
    */
    // assumption: configs, and actuals have shared category, and source
    if (configs.length === 0) return resolved_actuals  // safeguard against empty raw configs data
    if (revisions_keyed_by_id[target_revision.id] === undefined) return resolved_actuals    // safeguard against invalid revisions
    // filter out rows in configs that has later revision orders than target_revision
    const config_filtered = configs.filter( row => revisions_keyed_by_id[row.revision_id].revision_order <= target_revision.revision_order )
    const config_sorted = [...config_filtered].sort((a, b) => {
        // for revision, compare with id, sort with revision_order
        if (a.revision_id === b.revision_id) {
            return b.id - a.id 
        } else {
            return revisions_keyed_by_id[b.revision_id].revision_order - revisions_keyed_by_id[a.revision_id].revision_order
        }
    })
    const resolved_data = {}
    for (const full_data of config_sorted) {
        const { client_id, forecast_year, source_id, ...data} = full_data 
        const category_id = sources_keyed[source_id].cash_flow_category_id
        if (resolved_data[category_id] === undefined) {
            resolved_data[category_id] = {}
        }
        if (resolved_data[category_id][source_id] === undefined) {
            resolved_data[category_id][source_id] = {}
        }
        if (resolved_data[category_id][source_id]["configs"] === undefined) {
            resolved_data[category_id][source_id] = { ...resolved_actuals?.[category_id]?.[source_id], configs:data}
            const is_inherited = data.revision_id !== target_revision.id // records with later reivsion orders are not present, so if not equal means inherited
            resolved_data[category_id][source_id]["configs"]["is_inherited"] = is_inherited
            let projected_value 
            let method
            if (data.current_value !== null) {
                projected_value = data.current_value
                method = 'fixed'
            } else {
                projected_value = (resolved_data[category_id][source_id]["actuals"]?.value ?? 0) * (1 + data.perc_change/100)
                method = 'derived'
            }
            resolved_data[category_id][source_id]["configs"]["projected_value"] = projected_value
            resolved_data[category_id][source_id]["configs"]["method"] = method
            resolved_data[category_id][source_id]["configs"]["history"] = []
            if (!is_inherited) {
                const { history, is_inherited, ...data_subset } = data 
                resolved_data[category_id][source_id]["configs"]["history"].push(data_subset)   // only push data if it is not inherited
            }
        } else {
            if (data.revision_id === target_revision.id) {
                let projected_value, method
                if (data.current_value !== null) {
                    projected_value = data.current_value
                    method = 'fixed'
                } else {
                    projected_value = (resolved_data[category_id][source_id]["actuals"]?.value ?? 0) * (1 + data.perc_change/100)
                    method = 'derived'
                }
                data["projected_value"] = projected_value
                data["method"] = method
                resolved_data[category_id][source_id]["configs"]["history"].push(data)  // only push data if it is in the same revision
            }
        }
    }
    return resolved_data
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