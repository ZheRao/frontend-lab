// features/qbo-config/Modals.jsx

import { useRef, useEffect, useState } from 'react'
import { Lock } from 'lucide-react'
import { formatDate, formatValue } from '../helpers'

import { 
    MONTHS,
    allocationModeClassifier,
    initialAllocationDraft,
    manualTotal,
    allocationStatus
} from './helpers'

export function InitModal({ open, onModalClose, onRequestSubmit, client, forecast_year, available_sources, sources_keyed, categories_keyed, isBusy}) {
    // available_sources is in the shape of { cat: [source_ids], ...}
    // keyed objects will have the shape of { id: {id, name, ...}, ...}
    const dialogRef = useRef(null)

    useEffect(() => {
        const dialog = dialogRef.current 
        if (open) {
            if (!dialog.open) dialog.showModal()
        } else {
            if (dialog.open) dialog.close()
        }
    }, [open])

    const [sourceSelected, setSourceSelected] = useState([]) // [1, 2, 3, ...]

    const handleSelection = (source_id, checked) => {
        if (checked) {
            setSourceSelected(prev => [...prev, source_id])
        } else {
            setSourceSelected(prev => 
                prev.filter(id => id !== source_id)
            )
        }
    }

    const groups = Object.entries(available_sources)
    const nonSelected = sourceSelected.length === 0

    return (
        <dialog ref={dialogRef} onClose={()=>{setSourceSelected([]); onModalClose()}} className="dialog dialog--xwide">
            {/* the dialog */}
            <form 
                className="dialog-body"
                onSubmit={(event) => {
                    event.preventDefault()
                    onRequestSubmit({
                        client_id: client.id,
                        forecast_year,
                        source_ids: sourceSelected
                    })
                }}
            >
                {/* header section */}
                <header className="field-dialog__header">
                    <div className="field-dialog__title-row">
                        <h3 className="dialog-title">Add QBO Sources</h3>
                        <p className="field-dialog__context">
                            {client?.name} · {forecast_year}
                        </p>
                    </div>
                    <span className="field-dialog__subject">Select the sources you want to initialize.</span>
                </header>

                {/* selected sources count, clear option */}
                <div className="init-dialog__toolbar">
                    <span>{sourceSelected.length} selected</span>
                    <button 
                        type="button" 
                        className="text-button"
                        disabled={nonSelected}
                        onClick={()=>setSourceSelected([])}
                    >
                        Clear
                    </button>
                </div>

                {/* category cards */}
                {groups.length === 0 ? (
                    <p className="init-dialog__empty">Every QBO source is already added for this client and year.</p>
                ): (
                    <div className="source-groups">
                        {groups.map(
                            ([cat, source_ids]) => (
                                // category card 
                                <section key={cat} className="source-group">
                                    <div className="source-group__header">
                                        <h4 className="source-group__title">{categories_keyed[cat].name}</h4>
                                        <div className="source-group__actions">
                                            <button 
                                                type="button"
                                                className="text-button"
                                                onClick={()=>setSourceSelected(prev => [...new Set([...prev, ...source_ids])])}
                                            >
                                                Select all
                                            </button>
                                            <button 
                                                type="button"
                                                className="text-button"
                                                onClick={()=>{
                                                    const exclude = new Set(source_ids)
                                                    setSourceSelected(prev => prev.filter(s => !exclude.has(s)))
                                                }}
                                            >
                                                Clear
                                            </button>
                                        </div>
                                    </div>
                                    <ul className="source-group__list">
                                        {source_ids.map(source_id => (
                                            // source
                                            <li key={source_id}>
                                                <label className="source-option">
                                                    <input 
                                                        type="checkbox"
                                                        className="source-option__check"
                                                        checked={sourceSelected.includes(source_id)}
                                                        onChange={e => 
                                                            handleSelection(
                                                                source_id,
                                                                e.target.checked
                                                            )
                                                        }
                                                    />
                                                    {sources_keyed[source_id].name}
                                                </label>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            )
                        )}
                    </div>
                )}

                {/* info - initialization defaults */}
                <div className="init-dialog__defaults">
                    <h4 className="init-dialog__defaults-title">Initialization defaults</h4>
                    <span className="init-dialog_defaults-text">Prior actual $0 · Derived +2.5% · Even monthly distribution</span>
                </div>

                {/* buttons */}
                <div className="actions">
                    <button type="button" className="btn btn-secondary" onClick={onModalClose} disabled={isBusy}>
                        Cancel
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={isBusy || nonSelected}>
                        Initialize sources
                    </button>
                </div>
            </form>
        </dialog>
    )


}

export function QboEditModal({ open, onModalClose, onRequestSubmit, client, forecast_year, revision, full_data, revisions_keyed_id, processingBranch, sources_keyed, categories_keyed, isBusy}) {

    // data shape: inners of {cat_id: {source_id: {actuals/configs: data}} }
    // editContextQbo: {branch_type, source_id, cf_category_id}

    const actual_branch = processingBranch.type === 'qbo-actual'
    
    const data = actual_branch ? full_data?.actuals : full_data?.configs

    const dialogRef = useRef(null)

    useEffect(()=>{
        const dialog = dialogRef.current 
        if (open) {
            if (!dialog.open) dialog.showModal()
        } else {
            if (dialog.open) dialog.close()
        }
    }, [open])
    
    const record_revision = data?.revision_id && revisions_keyed_id[data.revision_id]

    const [draft, setDraft] = useState({ 
        branch: '',
        mode: null,
        value: '', 
        memo: null 
    })

    return (
        <dialog ref={dialogRef} onClose={onModalClose}  className="dialog dialog--xwide">
            <form 
                className="dialog-body"
                onSubmit={ event => {
                    event.preventDefault()
                    // draft, client_id, forecast_year, source_id, revision_id,
                    onRequestSubmit({
                        draft,
                        client_id: Number(client.id),
                        forecast_year,
                        source_id: processingBranch.source_id,
                        revision_id: Number(revision.id)
                    })
                }}
            >
                {/* title and meta data: source name, category, prior vs. current, client ... */}
                <header className="field-dialog__header">
                    <div className="field-dialog__title-row">
                        <h3 className="dialog-title">
                            {sources_keyed?.[processingBranch?.source_id].name}
                            <span className='value-field__badge'>
                                {actual_branch ? 'Prior Actual' : 'Current Projection'}
                            </span>
                        </h3>
                        <p className='field-dialog__context'>
                            {client.name} 
                            · {processingBranch.type==='qbo-actual' 
                                ? `Fiscal ${forecast_year-1}` 
                                : `Forecast ${forecast_year} · Rev ${revision.revision_order} · ${revision.name}`}
                        </p>
                    </div>
                    <span className="field-dialog__subject">{categories_keyed?.[processingBranch?.cf_category_id].name}</span>
                </header>

                {/* showing current field value for reference */}
                <div className="field-dialog__current">
                    {/* title + value */}
                    <span className="field-dialog__current-label">Current value</span>
                    <span className="field-dialog__current-value">
                        {data && (actual_branch ? `$${formatValue(data.value)}` : `$${formatValue(data.projected_value)}`)}
                        {/* reference: derived (by how much) or fixed */}
                        {data?.method && (
                            <span className="value-field__badge">
                                {data.method === 'derived' ? `Derived · +${data.perc_change}%` : 'Fixed · new'}
                            </span>
                        )}
                    </span>

                    {/* inheritance if applicable */}
                    {data === undefined ? (
                        <span className="field-dialog__status">No existing input</span>
                    ) : !actual_branch ? (
                        data.is_inherited ? (
                            <span className="field-dialog__status">
                                <span className="indicator indicator--inherited" aria-hidden="true" />
                                Inherited from Rev {record_revision?.revision_order} · {record_revision?.name}
                            </span>
                        ) : (
                            <span className="field-dialog__status">
                                <span className="indicator indicator--local" aria-hidden="true" />
                                Saved in this revision
                            </span>
                        )
                    ) : (
                        <span className="field-dialog__status">Applies to all revisions</span>
                    )}

                    {/* memo */}
                    {data?.memo && <p className="field-dialog__memo">Last memo: {data.memo}</p>}
                </div>

                {/* editing field */}
                {actual_branch ? (
                    // actual branch
                    <>
                        {/* value */}
                        <label className="field">
                            <span>
                                New Prior Actual Value <span className="field-dialog__unit-hint">($)</span>
                            </span>

                            <input 
                                className="input"
                                inputMode="decimal"
                                value={draft.value}
                                disabled={isBusy}
                                onChange={event => setDraft((prev) => ({...prev, value:event.target.value, branch: 'actual'}))}
                            />
                        </label>
                    </>
                ) : (
                    // config branch
                    <>
                        {/* value - conditional on mode - switch by button */}
                        <div className='field'>
                            {/* projection method */}
                            <h4 className="qbo-source__name">Projection method</h4>
                            <div className="source-group__actions" role="group">
                                <button 
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={() => setDraft(prev => ({...prev, branch: 'config', mode: 'derived', value: ''}))}
                                    disabled={draft?.mode === 'derived'}
                                >
                                    Derived
                                </button>
                                <button 
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={() => setDraft(prev => ({...prev, branch: 'config', mode:'fixed', value: ''}))}
                                    disabled={draft?.mode === 'fixed'}
                                >
                                        New
                                    </button>
                            </div>

                            {/* capturing actual value */}
                            {draft.mode !== null ? (
                                <label className="field">
                                    {draft.mode === 'derived' ? (
                                        <span>
                                            New percentage adjustments from prior year actual <span className="field-dialog__unit-hint">(%)</span>
                                        </span>
                                    ) : (
                                        <span>
                                            New projeted value <span className="field-dialog__unit-hint">($)</span>
                                        </span>
                                    )}

                                    <input 
                                        className="input"
                                        inputMode="decimal"
                                        value={draft.value}
                                        disabled={isBusy}
                                        onChange={event => setDraft(prev => ({...prev, value: event.target.value}))}
                                    />
                                </label>
                            ) : (
                                <p className="workspace__message">Select a projection mode to begin.</p>
                            )}
                        </div>
                    </>
                )}

                {/* memo */}
                <label className="field">
                    Memo (optional)
                    <textarea 
                        className="input"
                        rows={2}
                        value={draft?.memo ?? ''}
                        disabled={isBusy}
                        onChange={event => setDraft(prev => ({...prev, memo: event.target.value}))}
                    />
                </label>

                {/* action buttons */}
                <div className="actions">
                    <button type="button" className="btn btn-secondary" onClick={onModalClose} disabled={isBusy}>
                        Cancel 
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={isBusy}>
                        Save
                    </button>
                </div>
            </form>

            {/* history */}
            <section className="field-dialog__history" aria-labelledby='history-title'>
                <h4 id="history-title" className="field-dialog__history-title">
                    {!actual_branch ? `History in Rev ${revision.revision_order}` : 'History'}
                </h4>

                {data && data.history.length !== 0 ? (
                    <ol className="history-list">
                        {data.history.map((record, index) => (
                            <li key={record.id} className="history-entry">
                                <div className="history-entry__top">
                                    {/* condition display by branch/mode, mode separated by badge */}
                                    <span className="history-entry__value">
                                        {actual_branch ? (
                                            <>
                                                <span>{`$${formatValue(record?.value)}`}</span>
                                            </>
                                        ) :  (
                                            <>
                                                <span>{`$${formatValue(record?.projected_value)}`}</span>
                                                <span className="value-field__badge">
                                                    {record.method === 'derived' ? `Derived · +${record.perc_change}%` : 'Fixed · new'}
                                                </span>

                                            </>
                                        )}
                                        {index === 0 && <span className="history-entry__badge">Current</span>}
                                    </span>
                                    <span className="history-entry__meta">
                                        {formatDate(record.modified_at)} · {record.modified_by}
                                    </span>
                                </div>
                                <p className={record.memo ? "history-entry__memo" : "history-entry__memo history-entry__memo--empty"}>
                                    {record.memo ?? "No memo"}
                                </p>
                            </li>
                        ))}
                    </ol>   
                ) : (
                    <p className="field-dialog__empty">No edits in Rev {revision.revision_order}</p>
                )}
            </section>
        </dialog>
    )

}

const formatPerc = (perc) => `${perc.toFixed(2)}%`
const formatMoney = (value) => `$${formatValue(value)}`

export function AllocationViewModal({ open, onModalClose, onEdit, client, forecast_year, revision, data, projected_value, processingBranch, sources_keyed, isBusy }) {
    // data is shaped [{client_id, forecast_year, source_id, month_id, perc, modified_by, modified_at}, ...]
    const dialogRef = useRef(null)

    useEffect(() => {
        const dialog = dialogRef.current
        if (open) {
            if (!dialog.open) dialog.showModal()
        } else {
            if (dialog.open) dialog.close()
        }
    }, [open])

    const rows = data ?? []
    const mode = allocationModeClassifier(rows)
    const projection = projected_value ?? 0
    const amountOf = (perc) => projection * perc / 100

    // month_id → perc, for the manual table (missing months are 0)
    const percByMonth = new Map(rows.map(row => [row.month_id, row.perc]))
    const nonZero = rows.filter(row => row.perc !== 0).sort((a, b) => a.month_id - b.month_id)
    const total = rows.reduce((sum, row) => sum + row.perc, 0)

    const isRev1 = revision.revision_order === 1

    return (
        <dialog ref={dialogRef} onClose={onModalClose} className="dialog dialog--wide">
            <div className="dialog-body">
                {/* header: what this schedule belongs to */}
                <header className="field-dialog__header">
                    <div className="field-dialog__title-row">
                        <h3 className="dialog-title">Monthly allocation</h3>
                    </div>
                    <span className="field-dialog__subject">{sources_keyed?.[processingBranch?.source_id]?.name}</span>
                    <p className="field-dialog__context">
                        {client?.name} · Forecast {forecast_year}
                    </p>
                </header>

                {/* the amount being distributed */}
                <div className="alloc-view__projection">
                    <span className="alloc-view__projection-label">
                        Annual projection · Rev {revision?.revision_order}
                    </span>
                    <span className="alloc-view__projection-value">{formatMoney(projection)}</span>
                </div>

                {/* the schedule, presented by its inferred mode */}
                {nonZero.length === 0 ? (
                    <p className="field-dialog__empty">No allocation set for this source.</p>
                ) : mode === 'even' ? (
                    <section className="alloc-view__section">
                        <h4 className="alloc-view__title">Even distribution</h4>
                        <p className="dialog-text">Spread evenly across all 12 months.</p>
                        <p className="alloc-view__amount">{formatMoney(amountOf(100 / 12))}</p>
                        <p className="dialog-text">Approximate amount per month · {formatPerc(100 / 12)}</p>
                    </section>
                ) : mode === 'spread' ? (
                    <section className="alloc-view__section">
                        <h4 className="alloc-view__title">Selected months</h4>
                        <p className="dialog-text">Spread evenly across:</p>
                        <ul className="alloc-view__months">
                            {nonZero.map(row => (
                                <li key={row.month_id} className="alloc-view__month">{MONTHS[row.month_id - 1]}</li>
                            ))}
                        </ul>
                        <p className="alloc-view__amount">{formatMoney(amountOf(nonZero[0].perc))}</p>
                        <p className="dialog-text">
                            Approximate amount per selected month · {formatPerc(nonZero[0].perc)}
                        </p>
                    </section>
                ) : (
                    <section className="alloc-view__section">
                        <h4 className="alloc-view__title">Manual distribution</h4>
                        <table className="alloc-view__table">
                            <thead>
                                <tr>
                                    <th scope="col">Month</th>
                                    <th scope="col">Share</th>
                                    <th scope="col">Amount</th>
                                </tr>
                            </thead>
                            <tbody>
                                {MONTHS.map((name, index) => {
                                    const perc = percByMonth.get(index + 1) ?? 0
                                    return (
                                        <tr key={name} className={perc === 0 ? 'alloc-view__row--zero' : undefined}>
                                            <th scope="row">{name}</th>
                                            <td>{formatPerc(perc)}</td>
                                            <td>{formatMoney(amountOf(perc))}</td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                            <tfoot>
                                <tr>
                                    <th scope="row">Total</th>
                                    <td>{formatPerc(total)}</td>
                                    <td>{formatMoney(amountOf(total))}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </section>
                )}

                {/* what the numbers mean */}
                <p className="alloc-view__note">
                    The schedule applies to every revision; amounts use the Rev {revision?.revision_order} projection.
                    Displayed values are rounded to two decimal places, so monthly amounts may not sum exactly to the annual projection.
                </p>

                {/* actions */}
                <div className="alloc-view__footer">
                    {!isRev1 && (
                        <span className="alloc-view__lock">
                            <Lock size={14} aria-hidden="true" />
                            Editable in Rev 1 only
                        </span>
                    )}
                    <div className="actions">
                        <button type="button" className="btn btn-secondary" onClick={onModalClose}>
                            Close
                        </button>
                        {isRev1 && (
                            <button type="button" className="btn btn-primary" onClick={onEdit} disabled={isBusy}>
                                Edit
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </dialog>
    )
}

const ALLOCATION_MODES = [
    { key: 'even', label: 'Even' },
    { key: 'spread', label: 'Spread' },
    { key: 'manual', label: 'Manual' },
]

const STATUS_TEXT = {
    under: 'Under-allocated',
    complete: 'Fully allocated',
    over: 'Over-allocated',
}

// One line describing the stored schedule, for the "current allocation" box
function describeAllocation(rows) {
    const nonZero = (rows ?? []).filter(row => row.perc !== 0).sort((a, b) => a.month_id - b.month_id)
    if (nonZero.length === 0) return 'No allocation set'
    const mode = allocationModeClassifier(rows)
    if (mode === 'even') return 'Even distribution across 12 months'
    if (mode === 'spread') return `Spread evenly across ${nonZero.map(row => MONTHS[row.month_id - 1]).join(', ')}`
    const total = nonZero.reduce((sum, row) => sum + row.perc, 0)
    return `Manual distribution across ${nonZero.length} month${nonZero.length === 1 ? '' : 's'} · ${total.toFixed(2)}% total`
}

export function AllocationEditModal({ open, onCancel, onRequestSubmit, client, forecast_year, revision, data, projected_value, processingBranch, sources_keyed, isBusy }) {
    // data is the schedule already loaded by the view dialog:
    // [{client_id, forecast_year, source_id, month_id, perc, modified_by, modified_at}, ...]
    const dialogRef = useRef(null)

    useEffect(() => {
        const dialog = dialogRef.current
        if (open) {
            if (!dialog.open) dialog.showModal()
        } else {
            if (dialog.open) dialog.close()
        }
    }, [open])

    // Built once when the dialog mounts; each tab keeps its draft until the dialog closes
    const [draft, setDraft] = useState(() => initialAllocationDraft(data))

    const selectedCount = draft.spread.filter(Boolean).length
    const total = manualTotal(draft.manual)
    const status = allocationStatus(total)

    const setMode = (mode) => setDraft(prev => ({ ...prev, mode }))
    const toggleMonth = (i) => setDraft(prev => ({
        ...prev,
        spread: prev.spread.map((on, j) => (j === i ? !on : on)),
    }))
    const setManual = (i, text) => setDraft(prev => ({
        ...prev,
        manual: prev.manual.map((value, j) => (j === i ? text : value)),
    }))

    return (
        // Esc closes the native dialog: treat it as Cancel, back to the view dialog
        <dialog ref={dialogRef} onClose={onCancel} className="dialog dialog--wide">
            <form
                className="dialog-body"
                onSubmit={(event) => {
                    event.preventDefault()
                    onRequestSubmit({ draft, source_id: processingBranch.source_id })
                }}
            >
                {/* header */}
                <header className="field-dialog__header">
                    <div className="field-dialog__title-row">
                        <h3 className="dialog-title">Edit monthly allocation</h3>
                    </div>
                    <span className="field-dialog__subject">{sources_keyed?.[processingBranch?.source_id]?.name}</span>
                    <p className="field-dialog__context">
                        {client?.name} · Forecast {forecast_year} · Rev {revision?.revision_order}
                    </p>
                </header>

                {/* what is stored now */}
                <div className="field-dialog__current">
                    <span className="field-dialog__current-label">Current allocation</span>
                    <span className="alloc-edit__current">{describeAllocation(data)}</span>
                    <span className="field-dialog__status">Annual projection · ${formatValue(projected_value ?? 0)}</span>
                </div>

                {/* mode selector */}
                <div className="field">
                    <span id="alloc-mode-label">Allocation method</span>
                    <div className="revision-group" role="group" aria-labelledby="alloc-mode-label">
                        {ALLOCATION_MODES.map(m => {
                            const selected = draft.mode === m.key
                            return (
                                <button
                                    key={m.key}
                                    type="button"
                                    className={selected ? 'revision-button revision-button--selected' : 'revision-button'}
                                    aria-pressed={selected}
                                    disabled={isBusy}
                                    onClick={() => setMode(m.key)}
                                >
                                    {m.label}
                                </button>
                            )
                        })}
                    </div>
                </div>

                {/* one interface per mode */}
                {draft.mode === 'even' && (
                    <div className="alloc-edit__panel">
                        <p className="alloc-edit__panel-title">Evenly distributed across all 12 months</p>
                        <p className="dialog-text">{(100 / 12).toFixed(2)}% per month. No additional configuration required.</p>
                    </div>
                )}

                {draft.mode === 'spread' && (
                    <>
                        <p className="dialog-text">Select the months across which the annual amount is evenly distributed.</p>
                        <div className="alloc-edit__months" role="group" aria-label="Months">
                            {MONTHS.map((name, i) => (
                                <button
                                    key={name}
                                    type="button"
                                    className={draft.spread[i] ? 'alloc-edit__month alloc-edit__month--on' : 'alloc-edit__month'}
                                    aria-pressed={draft.spread[i]}
                                    disabled={isBusy}
                                    onClick={() => toggleMonth(i)}
                                >
                                    {name}
                                </button>
                            ))}
                        </div>
                        <div className="alloc-edit__summary">
                            <div>
                                <span className="field-dialog__current-label">Selected months</span>
                                <span className="alloc-edit__summary-value">{selectedCount} / 12</span>
                            </div>
                            <div>
                                <span className="field-dialog__current-label">Share per selected month</span>
                                <span className="alloc-edit__summary-value">
                                    {selectedCount === 0 ? '—' : `${(100 / selectedCount).toFixed(2)}%`}
                                </span>
                            </div>
                        </div>
                    </>
                )}

                {draft.mode === 'manual' && (
                    <>
                        <p className="dialog-text">Enter the percentage of the annual projection for each month. Blank months count as 0.</p>
                        <div className="alloc-edit__manual">
                            {MONTHS.map((name, i) => (
                                <label key={name} className="field">
                                    <span>{name} <span className="field-dialog__unit-hint">(%)</span></span>
                                    <input
                                        className="input"
                                        inputMode="decimal"
                                        value={draft.manual[i]}
                                        disabled={isBusy}
                                        onChange={(event) => setManual(i, event.target.value)}
                                    />
                                </label>
                            ))}
                        </div>
                        <div className={`alloc-edit__total alloc-edit__total--${status}`}>
                            <div className="alloc-edit__total-row">
                                <span className="alloc-edit__panel-title">Total allocation</span>
                                <span className="alloc-edit__total-value">{total.toFixed(2)}%</span>
                            </div>
                            <div className="alloc-edit__bar" aria-hidden="true">
                                <span style={{ width: `${Math.min(total, 100)}%` }} />
                            </div>
                            <span className="alloc-edit__total-status" role="status">{STATUS_TEXT[status]}</span>
                        </div>
                    </>
                )}

                {/* exactly what Save does */}
                <p className="alloc-edit__warning">
                    Saving replaces this source's entire monthly schedule. The schedule applies to every revision.
                </p>

                {/* actions */}
                <div className="actions">
                    <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={isBusy}>
                        Cancel
                    </button>
                    <button type="submit" className="btn btn-primary" disabled={isBusy}>
                        Save allocation
                    </button>
                </div>
            </form>
        </dialog>
    )
}