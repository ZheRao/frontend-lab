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


