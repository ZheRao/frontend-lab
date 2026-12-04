// features/quo-config/Overview.jsx

import { useState, useRef, useMemo } from 'react'
import { useSearchParams } from 'react-router'

import { postBatchInit } from './qboApi.js'

import {
    clients,
    revisions,
    cash_flow_categories,
    forecast_years,
    sources,
    sample_actuals,
    sample_configs,
    sample_allocations
} from './sampleData.js'

import { InitModal } from './Modals.jsx'

import CategoryCard from './CategoryCard.jsx'

import { ApiError } from '../../ApiError.js'

import './QboConfig.css'

/* 
resolved data needs to be
{
    category_id1: {
        source1: {
            actuals: {
                id, value, memo, modified_by, modified_at,
                history: [{id, value, memo, modified_by, modified_at}, ...]
            }
            configs: {  // for the raw data, ordered by revision_order, then by id, passed in only current revision unless inherited
                id, revision_id, perc_change, current_value, memo, modified_by, modified_at,
                projected_value,
                is_inherited: record_revision_order < current_revision_order,
                method: 'derived' | 'fixed'
                history: [{id, ..., projected_value, is_inherited, method}, ...]
            }
        }
    }
}
*/

// given a client id, forecast year, revision id and a list of valid clients, years and revisions, determine whether current URL is valid
import { urlStates, transformCatalog } from '../helpers.js'
import { organize_sources_under_category, resolve_actuals, resolve_configs } from './helpers.js'

import { UNKNOWN_ERROR } from '../errors_objs.js'

let render = 0

function Overview() {
    console.log(++render)
    // locks and generation counters
    const requestLock = useRef(false)
    const requestNum = useRef(0)

    // data states
    const [catalog, setCatalog] = useState({
        status: 'ready',  // 'loading' | 'ready' | 'error'
        clients: clients,
        revisions: revisions,
        cash_flow_categories: cash_flow_categories,
        forecast_years: forecast_years,
        sources: sources
    })
    // const [qboActuals, setQboActuals] = useState(null) // {client_id, forecast_year, rows}
    // const [qboConfig, setQboConfig] = useState(null)    // {client_id, forecast_year, rows}
    const [monthlyAllocation, setMonthlyAllocation] = useState(null)    // {client_id, fiscal_year, source_id, rows}

    // system states
    const [sysState, setSysState] = useState('idle')    // 'idle' | 'processing' | 'loading' | 'success'
    const [error, setError] = useState(null)    // {type, code, title, message, recovery}
    const isSysBusy = sysState !== 'idle' || error !== null || catalog.status !== 'ready'
    const [processingBranch, setProcessingBranch] = useState(null)  // {type, context, client_id, forecast_year} - type: 'qbo-actual' | 'qbo-config' | 'monthly-allocation' | 'init'

    // URL context - get URL context + setting up context
    const [searchParams, setSearchParams] = useSearchParams()
    const client_id = searchParams.get("client") && Number(searchParams.get("client"))
    const forecast_year = searchParams.get("year") && Number(searchParams.get("year"))
    const revision_id = searchParams.get("revision") && Number(searchParams.get("revision"))
    const client_year_context = `${client_id}|${forecast_year}`
    const all_context = `${client_year_context}|${revision_id}`
    // temp
    const [qboActuals, setQboActuals] = useState({
        client_id,
        forecast_year,
        rows: sample_actuals
    })
    const [qboConfig, setQboConfig] = useState({
        client_id,
        forecast_year,
        rows: sample_configs
    })
    // URL context - determine whether the current URL is valid
    const extract_ids = (list) => (list.map((l) => (l.id)))
    const valid_client_ids = extract_ids(catalog.clients)
    const valid_years = catalog.forecast_years.map((y) => (y.forecast_year))
    const valid_revisions = extract_ids(catalog.revisions)
    const url_state = urlStates({
        rawClientId: client_id,
        clientList: valid_client_ids,
        rawForecastYear: forecast_year,
        yearList: valid_years,
        rawRevisionId: revision_id,
        revisionList: valid_revisions
    })
    // URL context - matches actuals for actuals data fetch and displaying
    const actualsContextMatches = 
        url_state === 'valid' && 
        qboActuals?.client_id === client_id && 
        qboActuals?.forecast_year === forecast_year
    // URL context - matches configs for configs data fetch and displaying
    const configsContextMatches = 
        url_state === 'valid' && 
        qboConfig?.client_id === client_id &&
        qboConfig?.forecast_year === forecast_year 
    // URL context - determine whether the context matches the editing dialogs context, determines whether the editing dialogs can remain open
    const contextCanOpenEdit = 
        url_state === 'valid' && 
        processingBranch !== null && 
        processingBranch.context === all_context

    // resolved data
    const clients_keyed = useMemo(() => transformCatalog({
        catalog: catalog.sources,
        col: "id"
    }), [catalog.clients])
    const revisions_keyed_order = useMemo(() => transformCatalog({
        catalog: catalog.revisions,
        col: "revision_order"
    }), [catalog.revisions])
    const revisions_keyed_id = useMemo(() => transformCatalog({
        catalog: catalog.revisions,
        col: "id"
    }), [catalog.revisions])
    const cf_category_keyed = useMemo(() => transformCatalog({
        catalog: catalog.cash_flow_categories,
        col: "id"
    }), [catalog.cash_flow_categories])
    const sources_keyed = useMemo(() => transformCatalog({
        catalog: catalog.sources,
        col: "id"
    }), [catalog.sources])
    const resolved_actuals = useMemo(() => {
        if (!actualsContextMatches) return {}

        return resolve_actuals({
            actuals: qboActuals.rows,
            sources_keyed
        })
    }, [
        actualsContextMatches,
        qboActuals,
        sources_keyed
    ])
    const target_revision = revisions_keyed_id[revision_id]
    const resolved_data = useMemo(() => {
        if (!actualsContextMatches || !configsContextMatches || !target_revision) return {}

        return resolve_configs({
            configs: qboConfig.rows,
            resolved_actuals,
            target_revision,
            revisions_keyed_by_id: revisions_keyed_id,
            sources_keyed
        })
    }, [
        configsContextMatches,
        resolved_actuals,
        target_revision,
        revisions_keyed_id,
        sources_keyed
    ])
    // console.log("resolved_data: ", resolved_data)

    // for batch init - prepare client
    const client = clients_keyed[String(client_id)]
    const existing_sources = new Set((qboConfig?.rows ?? []).map(row => row.source_id))
    const available_sources = catalog.sources.filter(s => !existing_sources.has(s.id))
    const available_sources_organized = organize_sources_under_category(available_sources)


    // helpers - update URL
    const updateContext = (component, value) => {
        const next = new URLSearchParams(searchParams)

        next.set(component, value)
        if (component === "client" || component === "year") {
            next.set("revision", String(revisions_keyed_order[1].id))
        }
        setSearchParams(next)
    }
    // helpers - find item by column value
    const find_item_by_col = (obj, col, value) => (obj.filter((o) => (o[col] === value)))
    // helpers - sort object
    const sort_obj_asc = (obj, by) => ([...obj].sort((a, b) => a[by] - b[by]))
    const sort_obj_desc = (obj, by) => ([...obj].sort((a, b) => b[by] - a[by]))
    

    // async functions - runWrite
    const runWrite = async (action) => {
        if (sysState != 'idle' || isSysBusy || requestLock.current) return //safeguard against when system is not ready for a mutation

        // prepare system states
        requestLock.current = true // handled in finally if result is not stale
        setSysState('processing')   // handled in try/catch branches, error sets system to 'idle', success sets system to 'success'
        const currentRequestNum = ++requestNum.current

        // sending request 
        try {
            const result = await action()

            // if the result is stale, return 
            if (currentRequestNum !== requestNum.current) return 

            // refresh the data for actuals and configs
            const refreshResult = 'success'
            if (currentRequestNum !== requestNum.current) return 

            // success
            if (refreshResult === 'success') {
                setSysState('success')
                setProcessingBranch(null)
            } else if (refreshResult === 'stale') {
                setSysState(current => current==='processing' ? 'idle' : current)   // clear writer's pending, but if the system is under another loading, leave it alone
                return
            } else {
                setSysState('idle')
                setError({
                    type: "refresh",
                    code: "REFRESH_ERROR",
                    title: "Change Succeeded, Refresh Failed",
                    message: "Your change was confirmed by the server, but the updated list could not be retrieved.",
                    recovery: "refresh"
                })
            }
        } catch (err) {
            // set error and use recovery classifier to determine recovery if the result is not stale
            if (currentRequestNum !== requestNum.current) return 
            setSysState('idle')
            if (err instanceof ApiError && err.type === "non-retryable") {
                setError({
                    type: "non-retryable",
                    code: err.code,
                    title: "Request Rejected",
                    message: err.message,
                    recovery: "return-to-edit"
                })
            } else {
                setError(UNKNOWN_ERROR)
            }
        } finally {
            // reset request lock only if this request is not stale
            if (currentRequestNum === requestNum.current) {
                requestLock.current = false
            }
        }
    }

    // request handler - batch init
    const handleBatchInit = async ({ client_id, forecast_year, source_ids }) => {
        if (sysState != 'idle' || isSysBusy || requestLock.current) return //safeguard against when system is not ready for a mutation

        // context safeguard
        if (processingBranch?.type !== 'init' || processingBranch.context !== all_context) return 

        await runWrite(() => postBatchInit({
            client_id,
            forecast_year,
            source_ids
        }))
    }
    


    


    return (
       <div>
        {catalog.status !== 'ready' ? (
            <h2>Preparing catalog data</h2>
        ) : (
            <div className="config-page">
                {/* headers */}
                <header className="config-page__header">
                    <h1 className="config-page__title">QBO Input Configuration</h1>
                    <p className="config-page__subtitle">Forecast inputs by client and year</p>
                </header>

                {/* client/year selector + revision selector + config section */}
                <div className="workspace">
                    {/* top section before the actual config system */}
                    <section className="context" aria-label="Plan context">
                        {/* client and year selector */}
                        <div className="context__selectors">
                            {/* client selector */}
                            <div className="control">
                                <label htmlFor="client" className="control__label">Client</label>
                                <select 
                                    id="client"
                                    className="control__select"
                                    value={client_id ?? ""}
                                    onChange={(event) => updateContext("client", event.target.value)}
                                >
                                    <option value="" disabled>Please select a client</option>
                                    {catalog.clients.map((c) => (
                                        <option 
                                            key={c.id}
                                            value={c.id}
                                        >
                                            {c.name}
                                        </option>
                                    ))}
                                </select>
                            </div>


                            {/* year selector */}
                            <div className="control">
                                <label htmlFor="year" className="control__label">Forecast year</label>
                                <select 
                                    id="year"
                                    className="control__select"
                                    value={forecast_year ?? ""}
                                    onChange={(event) => updateContext("year", event.target.value)}
                                >
                                    <option value="" disabled>Please select a forecast year</option>
                                    {catalog.forecast_years.map((y) => (
                                        <option 
                                            key={y.forecast_year}
                                            value={y.forecast_year}
                                        >
                                            {y.forecast_year}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        {/* revision selector */}
                        {url_state === 'valid' && (
                            <div className="control">
                                {/* header and legend */}
                                <div className="control__label-row">
                                    <span className="control__label" id="revision-label">Revision</span>
                                    <p className="legend">
                                        <span className="indicator indicator--local" aria-hidden="true" /> Saved in this revision 
                                        <span className="indicator indicator--inherited" aria-hidden="true" /> Inherited
                                    </p>
                                </div>
                                {/* revision selector */}
                                <div className="revision-group" role="group" aria-labelledby='revision-label'>
                                    {(Object.keys(resolved_data).length === 0 
                                        ? [revisions_keyed_order["1"]]  // revision_order 1
                                        : sort_obj_asc(catalog.revisions,'revision_order')
                                    ).map((r) => {
                                        const is_selected = r.id === revision_id
                                        return (
                                            <button 
                                                key={r.id}
                                                type="button"
                                                className={is_selected ? "revision-button revision-button--selected" : "revision-button"}
                                                aria-pressed = {is_selected}
                                                onClick={() => updateContext("revision", String(r.id))}
                                            >
                                                {r.revision_order} · {r.name}
                                            </button>
                                        )
                                    })}
                                </div>
                            </div>
                        )}
                    </section>

                    {/* data section */}
                    {url_state === 'partial' ? (
                        <p className="workspace__message">Select a client and a forecast year to see its QBO financial inputs.</p>
                    ) : url_state === 'invalid'? (
                        <p className="workspace__message">This link doesn't match a known client, year, or revision. Choose them again above.</p>
                    ) : sysState === 'loading'? (
                        <p>Loading dialog</p>
                    ) : (
                        <section className="qbo-config">
                            {/* header and batch init button */}
                            <div className="qbo-config__header">
                                <h2 className="qbo-config__title">QBO Configurations</h2>
                                <div className="qbo-config__tools">
                                    <button 
                                        type="button"
                                        className="btn btn-secondary"
                                        disabled={isSysBusy}
                                        onClick={()=>{
                                            setProcessingBranch({
                                                type: 'init',
                                                context: all_context,
                                                client_id,
                                                forecast_year
                                            })
                                        }}
                                    >+ Add sources</button>
                                </div>
                            </div>

                            {/* expandable category section */}
                            <CategoryCard
                                sources_keyed={sources_keyed}
                                cf_categories_keyed={cf_category_keyed}
                                resolved_data={resolved_data}
                                current_revision_id={revision_id}
                                revisions_keyed_order={revisions_keyed_order}
                                forecast_year={forecast_year}
                            />
                        </section>
                    )}

                </div>

                {/* modals and dialogs */}
                <InitModal 
                    open={contextCanOpenEdit && processingBranch.type === 'init'}
                    onModalClose={()=>setProcessingBranch(null)}
                    client={client}
                    forecast_year={forecast_year}
                    available_sources={available_sources_organized}
                    sources_keyed={sources_keyed}
                    categories_keyed={cf_category_keyed}
                    isBusy={isSysBusy}
                    onRequestSubmit={handleBatchInit}
                />
            </div>
        )}
       </div>
    )
}

export default Overview