// features/qbo-config/helpers.js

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