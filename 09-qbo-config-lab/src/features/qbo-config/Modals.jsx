// features/qbo-config/Modals.jsx

import { useRef, useEffect, useState } from 'react'

import { formatDate, formatValue } from '../helpers'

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
