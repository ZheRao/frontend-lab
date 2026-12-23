// features/debt-schedule/Overview.jsx

import { useState, useRef, useEffect } from "react"
import { useSearchParams } from "react-router"

import { postDebtSchedule, patchDebtSchedule, deleteDebtSchedule, getDebtSchedule } from "./debtScheduleApi.js"
import { EditModal, DeleteLoanModal } from "./Modals.jsx"
import { LoanCard } from "./LoanCard.jsx"

import ErrorDialog from "../../ErrorDialog.jsx"
import { PendingDialog, SuccessDialog } from "../../Dialogs.jsx"

import { expandOrderedPayments, initializeOrderedPayments } from "./helpers.js"

import { urlStates, formatValue } from "../helpers.js"
import { UNKNOWN_ERROR } from '../errors_objs.js'
import { DEFAULT_SUCCESS_DURATION, MONTH_ABBR } from "../config.js"

import { getClients } from '../clients/clientApi.js'
import { getForecastYears } from '../forecast-years/forecastYearsApi.js'
import { getSources } from '../sources/sourcesApi.js'

import './DebtSchedule.css'
import { ApiError } from "../../ApiError.js"


const CATALOG_REFRESH_FAILURE_ERROR = {
    type: "refresh",
    code: "REFRESH_ERROR",
    title: "Debt Schedule System Failed to Initialize",
    message: "Debt schedule system cannot be initialized because of failing to retrieve data catalogs such as clients' record, sources. Please try reloading again.",
    recovery: "refresh-catalog"
}

const REFRESH_FAILURE_ERROR = {
    type: "refresh",
    code: "REFRESH_ERROR",
    title: "Debt Schedule Failed to Load",
    message: "The selected client's debt schedule data retrieval failed. Please try reloading again.",
    recovery: "refresh"
}


export default function Overview(){

    // catalog - state
    const catalogReadNum = useRef(0)
    const [catalog, setCatalog] = useState({
        status: 'loading',  // 'loading' | 'ready' | 'error'
        clients: [],
        forecast_years: [],
        sources: []
    })

    // catalog - start effect
    useEffect(()=>{
        const initialization = async () => {
            const result = await refreshCatalog()
            if (result === 'failure') {
                setError(CATALOG_REFRESH_FAILURE_ERROR)
            }
        }
        initialization()
    }, [])
    

    // catalog - refresh
    const refreshCatalog = async () => {
        const currentNum = ++catalogReadNum.current
        setCatalog( prev => ({
            ...prev,
            status: 'loading'
        }) )

        try {
            const [clients, forecast_years, sources] = await Promise.all([
                getClients(),
                getForecastYears(),
                getSources()
            ])

            if (currentNum === catalogReadNum.current) {
                setCatalog( prev => ({
                    ...prev,
                    status: 'ready',
                    clients,
                    forecast_years,
                    sources: sources.filter( s => (s.config_source_id === 4) )
                }) )
                return 'success'
            } else {
                return 'stale'
            }
        } catch (err) {
            if (currentNum === catalogReadNum.current) {
                setCatalog( prev => ({
                    ...prev,
                    status: 'error'
                }) )
                return 'failure'
            }
            return 'stale'
        }
    }

    // system states
    const [error, setError] = useState(null)    // { type, code, title, message, recovery }
    const [sysState, setSysState] = useState('idle')    // 'idle' | 'loading' | 'processing' | 'success'
    const isSysBusy = sysState !== 'idle' || error !== null || catalog.status !== 'ready'
    const [action, setAction] = useState('')    // '' | 'add' | 'edit' | 'delete'
        // 'add' branch: start from 'Add' button, empty draft, reset in runWrite if successful (preserve dialog for return-to-edit recovery), reset in error handling if not return-to-edit
        // 'edit' branch: start from loan card, capturing context, inherited draft, reset ...
        // 'delete' branch: start from loan card, confirm, reset on cancel or runWrite

    //  custom hook - disable 'Esc' while system busy
    useEffect(()=>{
        if (!isSysBusy) return 
        const blockEscape = (event) => {
            if (event.key==='Escape') event.preventDefault()
        }
        document.addEventListener('keydown', blockEscape, true)
        return () => document.removeEventListener('keydown', blockEscape, true)
    }, [isSysBusy])

    // URL states - read
    const [searchParams, setSearchParams] = useSearchParams()
    const client_id = searchParams.get("client") && Number(searchParams.get("client"))
    const client = catalog.clients.find( c => c.id === client_id )
    const forecast_year = searchParams.get("year") && Number(searchParams.get("year"))

    // URL state - useRef for across-context check
    const scopeRef = useRef({ client_id, forecast_year })
    scopeRef.current = { client_id, forecast_year }

    // URL states - validate
    const valid_client_ids = catalog.clients.map( c => c.id )
    const valid_years = catalog.forecast_years.map( y => y.forecast_year )
    const url_state = urlStates({
        rawClientId: client_id,
        clientList: valid_client_ids,
        rawForecastYear: forecast_year,
        yearList: valid_years,
        rawRevisionId: "1", // fixed to ensure revision always passes, because there's no revision in URL
        revisionList: [1]
    })


    // URL states - switch
    const updateContext = (key, value) => {
        if (key !== 'client' && key !== 'year') return
        const next = new URLSearchParams(searchParams)
        next.set(key, value)
        setSearchParams(next)
    }

    // debt schedule data - start effect
    useEffect(() => {
        if (catalog.status !== 'ready') return 

        const load = async () => {
            const result = await refresh()

            if (result === 'failure' || result === 'context-mismatch') {
                setError(REFRESH_FAILURE_ERROR)
            }
        }
        load()
    }, [catalog.status, client_id, forecast_year])

    // debt schedule data - data state
    const [editTarget, setEditTarget] = useState(null)   // the loan being edited, or null
    const [data, setData] = useState(null)  // { client_id, forecast_year, loans, summary }
    const isDataCurrent = 
        data !== null && 
        data.client_id === client_id &&
        data.forecast_year === forecast_year

    // debt schedule data - refresh
    const readNum = useRef(0)
    const refresh = async () => {
        const currentRead = ++readNum.current 
        

        if (url_state !== 'valid') {
            setData(null)
            setSysState('idle')
            return 'invalid-context'
        }
        
        setSysState('loading')

        try {
            const result = await getDebtSchedule({client_id, forecast_year})
            if (currentRead === readNum.current) {
                const currentScope = scopeRef.current
                if (result.client_id === currentScope.client_id && result.forecast_year === currentScope.forecast_year) {
                    setData(result)
                    return 'success'
                }
                return 'context-mismatch'
            }
            return 'stale'
        } catch (err) {
            if (currentRead === readNum.current) return 'failure'
            return 'stale'
        } finally {
            if (currentRead === readNum.current) {
                setSysState('idle')
            }
        }
    }

    // mutation - runWrite
    const requestLock = useRef(null)
    const mutationNum = useRef(0)
    const runWrite = async (mutationService) => {
        if (isSysBusy || requestLock.current) return 
        setSysState('processing')
        requestLock.current = true 
        const currentMutationNum = ++mutationNum.current
        

        try {
            const result = await mutationService()
            if (currentMutationNum === mutationNum.current) {
                setSysState('success')
                setAction('')
                setEditTarget(null)
                const currentScope = scopeRef.current
                if (result.client_id === currentScope.client_id && result.forecast_year === currentScope.forecast_year) {
                    ++readNum.current // invalidate potential outstanding reads, avoid overwritting new data extracted here
                    setData(result)
                }
            }
        } catch (err) {
            if (currentMutationNum === mutationNum.current) {
                setSysState('idle')
                if (err instanceof ApiError) {
                    if (err.type === 'refresh') {
                        setError({
                            type: err?.type,
                            code: err?.code,
                            message: err?.message,
                            title: 'Request Completed; Refresh Failed',
                            recovery: 'refresh'
                        })
                    } else if (err.code === 'NOT_FOUND') {
                        setError({
                            type: err?.type,
                            code: err?.code,
                            message: err?.message,
                            title: 'Loan Not Found',
                            recovery: 'refresh'
                        })
                    } else if (err.type === 'non-retryable') {
                        setError({
                            type: err?.type,
                            code: err?.code,
                            message: err?.message,
                            title: 'Request Failed',
                            recovery: 'return-to-edit'
                        })
                    } else {
                        setError(UNKNOWN_ERROR)
                    }
                } else {
                    setError(UNKNOWN_ERROR)
                }
            }
        } finally {
            if (currentMutationNum === mutationNum.current) {
                requestLock.current = false
            }
        }
    }

    // mutation - POST handler
    const validateDraft = (draft) => {
        if (draft.loan_name.trim() === '') {
            setError({
                type: "validation", 
                title: "Invalid Loan Name", 
                code: "INVALID_NAME",
                message: "Loan name cannot be missing or consist entirely of whitespace.",
                recovery: "return-to-edit"
            })
            return false
        }

        if (draft.source_id === null) {
            setError({
                type: "validation",
                title: "Missing Source",
                code: "INVALID_REFERENCE",
                message: "Select a source for the loan.",
                recovery: "return-to-edit"
            })
            return false
        }

        // Non-negative amount with at most two decimals: "15000", "15000.5", "15000.50"
        // Rejects "", "-5", "abc", "12.345", "15,000"
        const MONEY_PATTERN = /^\d+(\.\d{1,2})?$/

        const principal_text = String(draft.principal_outstanding).trim()
        if (!MONEY_PATTERN.test(principal_text)) {
            setError({
                type: "validation",
                title: "Invalid Principal Outstanding",
                code: "INVALID_VALUE",
                message: "Principal outstanding must be a non-negative number with at most two decimals (no commas).",
                recovery: "return-to-edit"
            })
            return false
        }
        
        const interest_converted = Number(draft.interest_rate)
        if (!Number.isFinite(interest_converted) || interest_converted < 0 || interest_converted > 100 ) {
           setError({
                type: "validation", 
                title: "Invalid Interest Rate", 
                code: "INVALID_PERC",
                message: "Interest rate must be numeric and between 0 and 100.",
                recovery: "return-to-edit"
            })
            return false
        }

        for (const raw_amount of draft.consolidated_month_amount.values()) {
            const amount_text = String(raw_amount).trim()
            if (amount_text === '') continue      // blank means no payment
            if (!MONEY_PATTERN.test(amount_text)) {
                setError({
                    type: "validation",
                    title: "Invalid Payment",
                    code: "INVALID_VALUE",
                    message: "Payments must be non-negative numbers with at most two decimals (no commas).",
                    recovery: "return-to-edit"
                })
                return false
            }
        }

        const has_payments = [...draft.consolidated_month_amount.values()].some( a => Number(a) > 0)

        if (draft.interest_included && !has_payments) {
           setError({
                type: "validation", 
                title: "Non Impact Loan", 
                code: "INVALID_VALUE",
                message: "This loan has zero payments and no extra interest contribution to the forecast cash flow.",
                recovery: "return-to-edit"
            })
            return false  
        }

        return true

    }
    const postHandler = async (draft) => {
        if (client_id !== draft?.client_id || forecast_year !== draft?.forecast_year) return 

        if (!validateDraft(draft)) return 

        const month_ids = []
        const amounts = []

        for (const [month, raw_amount] of draft.consolidated_month_amount) {
            const amount = Number(raw_amount)
            if (amount > 0) {
                month_ids.push(Number(month))
                amounts.push(amount)
            }
        }

        await runWrite(() => postDebtSchedule({
            client_id: draft.client_id,
            forecast_year: draft.forecast_year,
            source_id: draft.source_id,
            loan_name: draft.loan_name.trim(),
            memo: draft.memo?.trim() || null,
            principal_outstanding: Number(draft.principal_outstanding),
            interest_rate: Number(draft.interest_rate),
            interest_included: draft.interest_included,
            month_ids,
            amounts
        }))
    }

    // mutation - PATCH handler
    const patchHandler = async (draft) => {
        if (client_id !== draft?.client_id || forecast_year !== draft?.forecast_year) return 

        if (!validateDraft(draft)) return 

        const month_ids = []
        const amounts = []

        for (const [month, raw_amount] of draft.consolidated_month_amount) {
            const amount = Number(raw_amount)
            if (amount > 0) {
                month_ids.push(Number(month))
                amounts.push(amount)
            }
        }

        await runWrite(() => patchDebtSchedule({
            client_id: draft.client_id,
            forecast_year: draft.forecast_year,
            loan_id: draft.loan_id,
            source_id: draft.source_id,
            loan_name: draft.loan_name.trim(),
            memo: draft.memo?.trim() || null,
            principal_outstanding: Number(draft.principal_outstanding),
            interest_rate: Number(draft.interest_rate),
            interest_included: draft.interest_included,
            month_ids,
            amounts
        }))
    }

    // mutation - DELETE handler
    const deleteHandler = async () => {
        if (action !== 'delete' || editTarget === null) return 

        // no context check, because if client id or forecast year changes, the delete request would return NOT FOUND
        await runWrite(() => deleteDebtSchedule({
            client_id: client_id,   
            forecast_year: forecast_year,
            loan_id: editTarget.loan_id,
        }))
    }

    // error - handling
    const handleErrorRecovery = async () => {
        if (error === null) return 
        const recovery = error.recovery 

        // close error dialog
        setError(null)

        // reset action if recovery is not return-to-edit
        if (recovery !== 'return-to-edit') {
            setAction('')
            setEditTarget(null)
        }

        if (recovery === 'refresh') {
            const result = await refresh()

            if (result === 'failure' || result === 'context-mismatch') {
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
                <>
                    <PendingDialog 
                        open={catalog.status === 'loading'}
                        label="Initializing ..."
                    />
                    <ErrorDialog 
                        open={catalog.status === 'error'}
                        title={error?.title}
                        message={error?.message}
                        actionLabel="re-initialize"
                        onAction={handleErrorRecovery}
                    />
                </>
            ) : (
                // actual debt schedule
                <div className="config-page">
                    {/* headers */}
                    <header className="config-page__header">
                        <h1 className="config-page__title">Debt Schedule</h1>
                        <p className="config-page__subtitle">Forecast inputs by client and year (non-revisioned)</p>
                    </header>

                    <div className="workspace">
                        {/* client and year selector */}
                        <section className="context" aria-label="Plan context">
                            <div className="context__selectors">

                                {/* client selector */}
                                <div className="control">
                                    <label htmlFor="client" className="control__label">Client</label>
                                    <select 
                                        id="client"
                                        className="control__select"
                                        value={client_id ?? ""}
                                        onChange={event => updateContext("client", event.target.value)}
                                    >
                                        <option value="" disabled>Please select a client</option>
                                        {catalog.clients.map( c => (
                                            <option key={c.id} value={c.id}>
                                                {c.name}
                                            </option>
                                        ) )}
                                    </select>
                                </div>

                                {/* year selector */}
                                <div className="control">
                                    <label htmlFor="year" className="control__label">Forecast year</label>
                                    <select 
                                        id="year"
                                        className="control__select"
                                        value={forecast_year ?? ""}
                                        onChange={ event => updateContext("year", event.target.value) }
                                    >
                                        <option value="" disabled>Please select a forecast year</option>
                                        {catalog.forecast_years.map( y => (
                                            <option key={y.forecast_year} value={y.forecast_year} >
                                                {y.forecast_year}
                                            </option>
                                        ) )}
                                    </select>
                                </div>
                            </div>
                        </section>

                        {/* actual debt schedule system */}
                        {url_state === 'partial' ? (
                            <p className="workspace__message">Select a client and a forecast year to see its Debt Schedule inputs.</p>
                        ) : url_state === 'invalid' ? (
                            <p className="workspace__message">This link doesn't match a known client or forecast year. Choose them again above</p>
                        ) : (
                            <section className="debt-schedule">
                                {/* fiscal period line */}
                                <p className="debt-schedule__period">
                                    Fiscal period: {client.fiscal_year_end === 12 
                                                        ? `${MONTH_ABBR[1]} ${forecast_year} – ${MONTH_ABBR[12]} ${forecast_year}`
                                                        : `${MONTH_ABBR[client.fiscal_year_end+1]} ${forecast_year-1} – ${MONTH_ABBR[client.fiscal_year_end]} ${forecast_year}`}
                                </p>

                                {/* summary: two figures side by side */ }
                                {isDataCurrent && (
                                    <div className="debt-summary">
                                        <div className="debt-summary__item">
                                            <span className="debt-summary__label">Total scheduled payments</span>
                                            <span className="debt-summary__value">${formatValue(data?.summary?.total_scheduled_payments)}</span>
                                        </div>
                                        <div className="debt-summary__item">
                                            <span className="debt-summary__label">Unaccounted interest</span>
                                            <span className="debt-summary__value">${formatValue(data?.summary?.unaccounted_interest)}</span>
                                            <span className="debt-summary__note">Allocated evenly across the 12 months of the forecast year.</span>
                                        </div>
                                    </div>
                                )}

                                {/* header and add loan button */}
                                <div className="debt-schedule__header">
                                    <h2 className="debt-schedule__title">Loans</h2>
                                    <div className="debt-schedule__tools">
                                        <button 
                                            type="button"
                                            className="btn btn-secondary"
                                            disabled={isSysBusy}
                                            onClick={() => setAction('add')}
                                        >
                                            + Add loan
                                        </button>
                                    </div>
                                </div>

                                {/* expandable category section */}
                                {isDataCurrent && (
                                    <div className="debt-groups">
                                        {catalog.sources.filter( s => s.id !== 27 ).map( source => {
                                            const loans_filtered = data.loans.filter( l => l.source_id === source.id )
                                            const num_loans = loans_filtered.length

                                            return (
                                                // category + loan cards
                                                <details key={source.id} className="debt-group" open>
                                                    {/* category */}
                                                    <summary className="debt-group__summary">
                                                        <svg className="debt-group__chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                                                            <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                                                        </svg>
                                                        <span className="debt-group__title">{source.name}</span>
                                                        <span className="debt-group__count">{num_loans} loans</span>
                                                    </summary>

                                                    {/* loan cards */}
                                                    {num_loans === 0 ? (
                                                        <div className="debt-group__body">
                                                            <p className="debt-group__empty">No loans</p>
                                                        </div>
                                                    ) : (
                                                        <div className="debt-group__body">
                                                            {loans_filtered.map( loan => (
                                                                <LoanCard 
                                                                    key={loan.loan_id}
                                                                    loan={loan}
                                                                    fiscalYearEnd={client.fiscal_year_end}
                                                                    forecastYear={forecast_year}
                                                                    onEdit={(loan) => {
                                                                        setEditTarget(loan)
                                                                        setAction('edit')
                                                                    }}
                                                                    onDelete={(loan) => {
                                                                        setEditTarget(loan)
                                                                        setAction('delete')
                                                                    }}
                                                                    disabled={isSysBusy}
                                                                />
                                                            ) )}
                                                        </div>
                                                    )}
                                                </details>
                                            )
                                        } )}
                                    </div>
                                )}


                                {/* add/edit dialog */}
                                <EditModal 
                                    open={action === 'edit' || action === 'add'}
                                    action={action}
                                    onCancel={()=>{
                                        setAction('')
                                        setEditTarget(null)
                                    }}
                                    onSubmit={action === 'add' ? postHandler : patchHandler}
                                    sources={catalog.sources.filter( s => s.id !== 27 )}
                                    context={{
                                        client,
                                        forecast_year,
                                        consolidated_month_amount: 
                                            action === 'add' 
                                            ? initializeOrderedPayments(client.fiscal_year_end)
                                            : expandOrderedPayments({
                                                fiscal_year_end: client.fiscal_year_end,
                                                payments: editTarget?.payments ?? {}
                                            }),
                                        ...(action === 'edit' && editTarget !== null ? {
                                            loan_id: editTarget.loan_id,
                                            source_id: editTarget.source_id,
                                            loan_name: editTarget.loan_name,
                                            memo: editTarget.memo,
                                            principal_outstanding: editTarget.principal_outstanding,
                                            interest_rate: editTarget.interest_rate,
                                            interest_included: editTarget.interest_included,
                                        } : {})
                                    }}
                                    isBusy={isSysBusy}
                                />

                                {action === 'delete' && (
                                    <DeleteLoanModal
                                        open={action === 'delete'}
                                        onClose={()=>{
                                            setAction('')
                                            setEditTarget(null)
                                        }}
                                        onConfirm={deleteHandler}
                                        loan={editTarget}
                                        isBusy={isSysBusy}
                                    />
                                )}

                            </section>
                        )}
                    </div>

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
                        duration={DEFAULT_SUCCESS_DURATION}
                    />

                    <ErrorDialog 
                        open={error !== null}
                        title={error?.title}
                        message={error?.message}
                        actionLabel={error?.recovery === 'refresh' ? 'Refresh Debt Schedule' : "Close"}
                        onAction={handleErrorRecovery}
                    />
                </div>
            )}
        </div>
    )
}