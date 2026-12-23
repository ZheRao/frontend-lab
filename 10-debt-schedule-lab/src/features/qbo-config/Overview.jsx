// features/quo-config/Overview.jsx

import { useState, useRef, useMemo, useEffect } from 'react'
import { useSearchParams } from 'react-router'

import { postBatchInit, getQboConfig, postQboConfig } from './qboConfigApi.js'
import { getQboActual, postQboActual } from '../qbo-actual/qboActualApi.js'
import { getMonthlyAllocation, putMonthlyAllocation } from '../monthly-allocation/monthAllocationApi.js'


import { 
    InitModal,
    QboEditModal,
    AllocationViewModal,
    AllocationEditModal
} from './Modals.jsx'

import { buildAllocationPayload } from './helpers.js'

import CategoryCard from './CategoryCard.jsx'

import { ApiError } from '../../ApiError.js'

import './QboConfig.css'

import { getClients } from '../clients/clientApi.js'
import { getRevisions } from '../revisions/revisionsApi.js'
import { getForecastYears } from '../forecast-years/forecastYearsApi.js'
import { getCFCategory } from '../cash-flow-categories/cashFlowCatApi.js'
import { getSources } from '../sources/sourcesApi.js'

import { 
    PendingDialog,
    SuccessDialog
} from '../../Dialogs.jsx'

import ErrorDialog from '../../ErrorDialog.jsx'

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


const CATALOG_REFRESH_FAILURE_ERROR = {
    type: "refresh",
    code: "REFRESH_ERROR",
    title: "QBO Configuration System Failed to Initialize",
    message: "QBO configuration system cannot be initialized because of failing to retrieve data catalogs such as clients' record, sources, cash flow categories, etc. Please try reloading again.",
    recovery: "refresh-catalog"
}

const REFRESH_FAILURE_ERROR = {
    type: "refresh",
    code: "REFRESH_ERROR",
    title: "QBO Config Failed to Load",
    message: "The selected client's QBO actuals or configs failed. Please try reloading again.",
    recovery: "refresh"
}

const ALLOCATION_REFRESH_FAILURE_ERROR = {
    type: "refresh",
    code: "REFRESH_ERROR",
    title: "Monthly Allocation Failed to Load",
    message: "The selected client's allocation retrieval failed. Please try re-opening the target allocation again.",
    recovery: "reclick-allocation"
}



let render = 0

function Overview() {
    // console.log(++render)
    // locks and generation counters
    const requestLock = useRef(false)
    const requestNum = useRef(0)
    const catalogReadNum = useRef(0)
    const readNum = useRef(0)
    const allocationReadNum = useRef(0)

    // data states
    const [catalog, setCatalog] = useState({
        status: 'loading',  // 'loading' | 'ready' | 'error'
        clients: [],
        revisions: [],
        cash_flow_categories: [],
        forecast_years: [],
        sources: []
    })
    const [qboActuals, setQboActuals] = useState(null) // {client_id, forecast_year, rows}
    const [qboConfig, setQboConfig] = useState(null)    // {client_id, forecast_year, rows}
    const [monthlyAllocation, setMonthlyAllocation] = useState(null)    // {client_id, fiscal_year, source_id, rows}

    // system states
    const [sysState, setSysState] = useState('idle')    // 'idle' | 'processing' | 'loading' | 'success'
    const [error, setError] = useState(null)    // {type, code, title, message, recovery}
    const isSysBusy = sysState !== 'idle' || error !== null || catalog.status !== 'ready'
    const [processingBranch, setProcessingBranch] = useState(null)  // {type, context, source_id, cf_category_id, mode, projected_value} - 
                                                                    //  type: 'qbo-actual' | 'qbo-config' | 'monthly-allocation' | 'init'
                                                                    // mode: 'view' | 'edit'

    // URL context - get URL context + setting up context
    const [searchParams, setSearchParams] = useSearchParams()
    const client_id = searchParams.get("client") && Number(searchParams.get("client"))
    const forecast_year = searchParams.get("year") && Number(searchParams.get("year"))
    const revision_id = searchParams.get("revision") && Number(searchParams.get("revision"))
    const client_year_context = `${client_id}|${forecast_year}`
    const all_context = `${client_year_context}|${revision_id}`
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
    // URL context - determine whether the context for monthly allocation matches with the current context
    const allocationContextMatches = 
        url_state === 'valid' && 
        monthlyAllocation?.client_id === client_id && 
        monthlyAllocation?.forecast_year === forecast_year && 
        monthlyAllocation?.source_id === processingBranch?.source_id
    
    
    // custom hook - catalog fetching, at start of mounting
    useEffect(() => {
        const initLoad = async () => {
            const result = await refreshCatalog()
            if (result === 'failure') {
                setError(CATALOG_REFRESH_FAILURE_ERROR)
            }
        }
        initLoad()
    }, [])

    // custom hook - fetching QBO actual + config + monthly allocation
    useEffect(() => {
        if (catalog.status !== 'ready') return // if catalog hasn't been successfully fetched, don't start QBO config system data refresh
        if (!client_id || !forecast_year) return 

        const load = async () => {
            const result = await refresh()

            if (result === 'failure') {
                setError(REFRESH_FAILURE_ERROR)
            }
        }
        load()
    }, [catalog.status, client_id, forecast_year])

    //  custom hook - disable 'Esc' while system busy
    useEffect(()=>{
        if (!isSysBusy) return 
        const blockEscape = (event) => {
            if (event.key==='Escape') event.preventDefault()
        }
        document.addEventListener('keydown', blockEscape, true)
        return () => document.removeEventListener('keydown', blockEscape, true)
    }, [isSysBusy])

    // resolved data
    const clients_keyed = useMemo(() => transformCatalog({
        catalog: catalog.clients,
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
        qboConfig,
        resolved_actuals,
        target_revision,
        revisions_keyed_id,
        sources_keyed
    ])

    // for batch init & edit modals - prepare client
    const client = clients_keyed[String(client_id)]
    // for batch init - prepare existing sources
    const existing_sources = new Set((qboConfig?.rows ?? []).map(row => row.source_id))
    const available_sources = catalog.sources.filter(s => !existing_sources.has(s.id))
    const available_sources_organized = organize_sources_under_category(available_sources)
    // for edit modals - prepare revision
    const revision = revisions_keyed_id[String(revision_id)]
    // for QBO edit modal - prepare exact data point
    const qbo_edit_field = processingBranch === null ? undefined : resolved_data?.[processingBranch?.cf_category_id]?.[processingBranch?.source_id]


    // helpers - update URL
    const updateContext = (component, value) => {
        const next = new URLSearchParams(searchParams)

        next.set(component, value)
        if (component === "client" || component === "year") {
            next.set("revision", String(revisions_keyed_order[1].id))
        }
        setSearchParams(next)
    }
    // helpers - sort object
    const sort_obj_asc = (obj, by) => ([...obj].sort((a, b) => a[by] - b[by]))
    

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
            const refreshResult = await refresh({ part_of_write: true })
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
                    recovery: err.code !== 'EXCLUSIVITY_VIOLATION' ? 'return-to-edit' : 'refresh'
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

    // async funciton - refreshCatalog
    const refreshCatalog = async () => {
        const currentReadNum = ++catalogReadNum.current 
        setCatalog((prev) => ({
            ...prev,
            status: 'loading'
        }))

        try {
            const [clients, revisions, forecast_years, sources, cash_flow_categories] = await Promise.all([
                getClients(),
                getRevisions(),
                getForecastYears(),
                getSources(),
                getCFCategory()
            ])

            if (currentReadNum === catalogReadNum.current) {
                setCatalog((prev) => ({
                    ...prev,
                    status: 'ready',
                    clients,
                    revisions,
                    forecast_years,
                    sources: sources.filter(s => (s.config_source_id === 1 || s.config_source_id === 2)),
                    cash_flow_categories
                }))
                return 'success'
            } else {
                return 'stale'
            }
        } catch (err) {
            if (currentReadNum === catalogReadNum.current) {
                setCatalog((prev) => ({
                    ...prev,
                    status: 'error'
                }))
                return 'failure'
            } else {
                return 'stale'
            }
        }
    }

    // async functions - refresh
    const refresh = async ({ part_of_write = false} = {}) => {
        if (url_state !== 'valid') return   // guard against invalid url state change after error pops up
        const currentRead = ++readNum.current 
        // reset edit context here
        // reset draft here if applicable
        if (!part_of_write){
            // if it's part of write, the system is already in processing, if not, set system to loading
            setSysState('loading')
        }

        try {
            const [actuals, configs] = await Promise.all([
                getQboActual(client_id, forecast_year),
                getQboConfig(client_id, forecast_year)
            ])

            if (currentRead === readNum.current) {
                setQboActuals({
                    client_id,
                    forecast_year,
                    rows: actuals
                })
                setQboConfig({
                    client_id,
                    forecast_year,
                    rows: configs
                })

                return 'success'
            }

            return 'stale'
        } catch (err) {
            if (currentRead !== readNum.current) return 'stale'
            return 'failure'
        } finally {
            if (!part_of_write && currentRead === readNum.current) {
                // if part of write, system state will be set to 'success', so shouldn't set to 'idle'
                setSysState('idle') // if there's error, system is still in busy mode through error, reset system state itself to idle
            }
        }
    }

    // async function - refresh allocation
    const refreshAllocation = async (source_id) => {
        if (url_state !== 'valid') return   // guard against invalid url state change after error pops up
        const currentRead = ++allocationReadNum.current 
        setSysState('loading')

        try {
            const rows = await getMonthlyAllocation(client_id, forecast_year, source_id)
            if (currentRead === allocationReadNum.current) {
                setMonthlyAllocation({
                    client_id,
                    forecast_year,
                    source_id,
                    rows
                })
                return 'success'
            }
            return 'stale'
        } catch (err) {
            if (currentRead !== allocationReadNum.current) return 'stale'
            return 'failure'
        } finally {
            if (currentRead === allocationReadNum.current) setSysState('idle')
        }

    }

    // request handler - batch init
    const handleBatchInit = async ({ client_id, forecast_year, source_ids }) => {
        if (sysState !== 'idle' || isSysBusy || requestLock.current) return //safeguard against when system is not ready for a mutation

        // context safeguard
        if (processingBranch?.type !== 'init' || processingBranch.context !== all_context) return 

        await runWrite(() => postBatchInit({
            client_id,
            forecast_year,
            source_ids
        }))
    }

    // selection handler - when edit for actual or config is clicked
    const handleEditSelectQBO = ({ type, source_id, cf_category_id }) => {
        setProcessingBranch({
            type,
            context: all_context,
            source_id,
            cf_category_id
        })
    }

    // selection handler - when view monthly allocation is clicked
    const handleViewAllocation = async ({ source_id, projected_value }) => {
        if (isSysBusy) return 
        const refreshResult = await refreshAllocation(source_id)

        if (refreshResult === "failure") {
            setError(ALLOCATION_REFRESH_FAILURE_ERROR)
        } else if (refreshResult === 'success') {
            setProcessingBranch({
                type: 'monthly-allocation',
                context: all_context,
                source_id,
                mode: 'view',
                projected_value
            })
        }

    }

    // request handler - monthly allocation modification
    const handleAllocationSubmit = async ({ draft, source_id }) => {
        if (sysState !== 'idle' || isSysBusy || requestLock.current) return
        if (processingBranch?.type !== 'monthly-allocation' || processingBranch.mode !== 'edit' || processingBranch.context !== all_context) return
        if (revision?.revision_order !== 1) return      // schedules are editable in revision 1 only

        const payload = buildAllocationPayload(draft)
        if (payload.error) {
            setError({
                type: "validation",
                title: "Invalid Allocation",
                code: "INVALID_ALLOCATION",
                message: payload.error,
                recovery: "return-to-edit"
            })
            return
        }

        // on success runWrite clears processingBranch: the allocation session closes
        await runWrite(() => putMonthlyAllocation({
            client_id,
            forecast_year,
            source_id,
            month_ids: payload.month_ids,
            percs: payload.percs
        }))
    }

    // request handler - QBO actuals and configs append
    const handleEditSubmitQBO = async ({ draft, client_id, forecast_year, source_id, revision_id }) => {
        // draft shape: {branch, mode, value, memo}, branch: 'actual' | 'config'; mode: null | 'derived' | 'fixed'
        if (sysState !== 'idle' || isSysBusy || requestLock.current) return 
        if ((processingBranch.type !== 'qbo-actual' && processingBranch.type !== 'qbo-config') || processingBranch.context != all_context) return 

        const value = draft?.value 
        const memo = draft?.memo

        // validate 'value' input
        if (value.trim() === '') {
            setError({
                type: "validation", 
                title: "Invalid Value", 
                code: "INVALID_VALUE",
                message: "Value cannot be missing or consist entirely of whitespace",
                recovery: "return-to-edit"
            })
            return
        }

        const value_converted = Number(value)

        if (!Number.isFinite(value_converted)) {
            setError({
                type: "validation", 
                title: "Invalid Value", 
                code: "INVALID_VALUE",
                message: "Value must be numeric",
                recovery: "return-to-edit"
            })
            return
        }

        if (draft.branch === 'config' && draft.mode === 'derived' && (value_converted < 0)) {
            setError({
                type: "validation", 
                title: "Invalid Value", 
                code: "INVALID_VALUE",
                message: "Percentage must be >= 0 (%)",
                recovery: "return-to-edit"
            })
            return
        }

        if (draft.branch === 'actual') {
            await runWrite(() => postQboActual({
                client_id,
                forecast_year,
                source_id,
                value: value_converted,
                memo: memo?.trim() || null
            }))
        } else if (draft.branch === 'config') {
            if (draft.mode === 'derived') {
                await runWrite(() => postQboConfig({
                    client_id,
                    forecast_year,
                    source_id,
                    revision_id,
                    perc_change: value_converted,
                    current_value: null,
                    memo: memo?.trim() || null
                }))
            } else {
                await runWrite(() => postQboConfig({
                    client_id,
                    forecast_year,
                    source_id,
                    revision_id,
                    perc_change: null,
                    current_value: value_converted,
                    memo: memo?.trim() || null
                }))
            }
        } else {
            setError({
                type: "validation", 
                title: "Invalid Input", 
                code: "INVALID_INPUT",
                message: `Draft should contain 'config' or 'actual' branch, got ${draft?.branch}`,
                recovery: "return-to-edit"
            })
            return
        }
    }

    // error handler
    const handleErrorRecovery = async () => {
        if (error === null) return 
        const recovery = error.recovery
        // close error dialog 
        setError(null)
        if (recovery !== 'return-to-edit') setProcessingBranch(null)

        // execute appropriate recovery mechanics
        if (recovery === 'refresh') {
            const result = await refresh()

            if (result === 'failure') {
                setError(REFRESH_FAILURE_ERROR)
            }
        } else if (recovery === 'refresh-catalog') {
            const result = await refreshCatalog()

            if (result === 'failure') {
                setError(CATALOG_REFRESH_FAILURE_ERROR)
            }
        }
    }
    


    


    return (
       <div>
        {catalog.status !== 'ready' ? (
            <div>
                <PendingDialog
                    open={catalog.status === 'loading'}
                    label='Initializing ...'
                />

                <ErrorDialog
                    open={error !== null}
                    title={error?.title}
                    message={error?.message}
                    actionLabel={'re-initialize'}
                    onAction={handleErrorRecovery}
                />
            </div>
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
                                                context: all_context
                                            })
                                        }}
                                    >+ Add sources</button>
                                </div>
                            </div>

                            {/* expandable category section */}
                            {configsContextMatches && (
                                Object.keys(resolved_data).length === 0 ? (
                                    <p className="workspace__message">No QBO configured for this year yet.</p>
                                ): (
                                    <CategoryCard
                                        sources_keyed={sources_keyed}
                                        cf_categories_keyed={cf_category_keyed}
                                        resolved_data={resolved_data}
                                        current_revision_id={revision_id}
                                        revisions_keyed_order={revisions_keyed_order}
                                        forecast_year={forecast_year}
                                        onFieldSelect={handleEditSelectQBO}
                                        handleViewAllocation={handleViewAllocation}
                                    />
                                )
                            )}
                        </section>
                    )}

                </div>

                {/* modals and dialogs */}
                {contextCanOpenEdit && processingBranch.type === 'init' &&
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
                }
                {contextCanOpenEdit && (processingBranch.type === 'qbo-actual' || processingBranch.type === 'qbo-config') &&
                    <QboEditModal
                        open={contextCanOpenEdit && (processingBranch.type === 'qbo-actual' || processingBranch.type === 'qbo-config')}
                        onModalClose={()=>setProcessingBranch(null)}
                        client={client}
                        forecast_year={forecast_year}
                        revision={revision}
                        sources_keyed={sources_keyed}
                        categories_keyed={cf_category_keyed}
                        revisions_keyed_id={revisions_keyed_id}
                        isBusy={isSysBusy}
                        full_data={qbo_edit_field}
                        processingBranch={processingBranch}
                        onRequestSubmit={handleEditSubmitQBO}
                    />
                }
                {contextCanOpenEdit && (processingBranch.type === 'monthly-allocation') && (
                    processingBranch.mode === 'view' ? (
                        <AllocationViewModal 
                            open={contextCanOpenEdit && processingBranch.type==='monthly-allocation' && processingBranch.mode==='view'}
                            onModalClose={()=>setProcessingBranch(null)}
                            client={client}
                            forecast_year={forecast_year}
                            revision={revision}
                            data={allocationContextMatches ? monthlyAllocation.rows : undefined}
                            projected_value={processingBranch?.projected_value}
                            sources_keyed={sources_keyed}
                            isBusy={isSysBusy}
                            onEdit={()=>setProcessingBranch((prev)=>({...prev, mode: 'edit'}))}
                        />

                    ) : (
                        <AllocationEditModal
                            open={contextCanOpenEdit && processingBranch.type === 'monthly-allocation' && processingBranch.mode === 'edit'}
                            onCancel={() => setProcessingBranch(prev => ({ ...prev, mode: 'view' }))}
                            onRequestSubmit={handleAllocationSubmit}
                            client={client}
                            forecast_year={forecast_year}
                            revision={revision}
                            data={allocationContextMatches ? monthlyAllocation.rows : undefined}
                            projected_value={processingBranch.projected_value}
                            processingBranch={processingBranch}
                            sources_keyed={sources_keyed}
                            isBusy={isSysBusy}
                        />
                    )
                )}

                <PendingDialog 
                    open={sysState === 'processing'}
                    label='Processing ...'
                />

                <PendingDialog 
                    open={sysState === 'loading'}
                    label='Loading Data ...'
                />
                <SuccessDialog
                    open={sysState === 'success'}
                    message='Request Succeeded!'
                    onDone={()=>setSysState('idle')}
                    duration={500}
                />

                <ErrorDialog 
                    open={error !== null}
                    title={error?.title}
                    message={error?.message}
                    actionLabel={error?.recovery === 'refresh' ? 'Refresh QBO Config Data' : 'Close'}
                    onAction={handleErrorRecovery}
                />

            </div>
        )}
       </div>
    )
}

export default Overview