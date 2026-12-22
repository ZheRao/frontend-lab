// features/debt-schedule/Overview.jsx

import { useState, useRef, useEffect } from "react"
import { useSearchParams } from "react-router"

import { postDebtSchedule, patchDebtSchedule, deleteDebtSchedule, getDebtSchedule } from "./debtScheduleApi.js"
import { EditModal } from "./Modals.jsx"

import ErrorDialog from "../../ErrorDialog.jsx"
import { PendingDialog, SuccessDialog } from "../../Dialogs.jsx"

import { expandOrderedPayments, initializeOrderedPayments } from "./helpers.js"

import { urlStates } from "../helpers.js"

import { getClients } from '../clients/clientApi.js'
import { getForecastYears } from '../forecast-years/forecastYearsApi.js'
import { getSources } from '../sources/sourcesApi.js'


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
    const [sysState, setSysState] = useState('idle')    // 'idle' | 'loading' | 'pending' | 'success'
    const isSysBusy = sysState !== 'idle' || error !== null || catalog.status !== 'ready'
    const [action, setAction] = useState('')    // '' | 'add' | 'edit' | 'delete'
        // 'add' branch: start from 'Add' button, empty draft, reset on runWrite (success or failure, in finally block)
        // 'edit' branch: start from loan card, capturing context, inherited draft, reset on runWrite (success or failure, in finally block)
        // 'delete' branch: start from loan card, confirm, reset on cancel or runWrite


    // URL states - read
    const [searchParams, setSearchParams] = useSearchParams()
    const client_id = searchParams.get("client") && Number(searchParams.get("client"))
    const client = catalog.clients.find( c => c.id === client_id )
    const forecast_year = searchParams.get("year") && Number(searchParams.get("year"))

    // URL states - validate
    const valid_client_ids = catalog.clients.map( c => c.id )
    const valid_years = catalog.forecast_years.map( y => y.forecast_year )
    const url_state = urlStates({
        rawClientId: client_id,
        clientList: valid_client_ids,
        rawForecastYear: forecast_year,
        yearList: valid_years,
        rawRevisionId: "1",
        revisionList: [1]
    })


    // URL states - switch
    const updateContext = (key, value) => {
        if (key !== 'client' && key !== 'year') return
        const next = new URLSearchParams(searchParams)
        next.set(key, value)
        setSearchParams(next)
    }

    
    // error - handling
    const handleErrorRecovery = () => {
        // handle error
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


                                {/* add/edit dialog */}
                                <EditModal 
                                    open={action === 'edit' || action === 'add'}
                                    action={action}
                                    onCancel={()=>setAction('')}
                                    onSubmit={null}
                                    sources={catalog.sources.filter( s => s.id !== 27 )}
                                    context={{
                                        client,
                                        forecast_year,
                                        consolidated_month_amount: 
                                            action === 'add' 
                                            ? initializeOrderedPayments(client.fiscal_year_end)
                                            : []
                                    }}
                                />

                            </section>
                        )}
                    </div>
                </div>
            )}
        </div>
    )
}