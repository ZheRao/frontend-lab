// features/qbo-config/Modals.jsx

import { useRef, useEffect, useState } from 'react'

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