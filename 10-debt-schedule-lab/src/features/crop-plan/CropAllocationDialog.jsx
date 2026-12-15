// features/crop-plan/CropAllocationDialog.jsx
//
// One crop allocation session. Overview mounts it while `allocationContext`
// is set, keyed by client + forecast year + crop, and unmounts it to close.
//
// Owns: the crop schedule GET and its rows, the selected source, view/edit mode.
// Does not own: system state, the PUT, coverage, or error dialogs (Overview).

import { useEffect, useRef, useState } from 'react'
import { CalendarPlus, Pencil } from 'lucide-react'
import { getCropAllocation } from '../monthly-allocation/cropAllocationApi'
import {
    allocationModeClassifier,
    groupRowsBySource,
    monthlyPercs,
} from '../monthly-allocation/allocationHelpers'
import {
    AllocationMonthGrid,
    AllocationTotal,
    CropAllocationEditDialog,
} from './CropAllocationEditDialog'

const METHOD_LABEL = { even: 'Even', spread: 'Spread', manual: 'Manual' }

export function CropAllocationDialog({
    clientId,
    forecastYear,
    cropId,
    clientName,
    cropName,
    sources,              // the 7 crop-plan sources, catalog order: [{ id, name }, ...]
    isSystemBusy,
    onClose,              // Overview: allocationContext → null
    onLoadError,          // Overview: show the error with `dismiss` recovery (VIEW-5)
    onSave,               // Overview's PUT handler: ({ sourceId, applyToAll, month_ids, percs })
    onValidationError,    // Overview: show the message with return-to-edit (EDIT-7)
}) {
    const dialogRef = useRef(null)
    const [rows, setRows] = useState(null)                                   // null while loading
    const [selectedSourceId, setSelectedSourceId] = useState(sources[0]?.id) // Current production (D2)
    const [mode, setMode] = useState('view')

    // Latest callbacks, so the load effect below runs once per instance
    // even if Overview passes new function identities on every render.
    const callbacks = useRef({ onClose, onLoadError })
    useEffect(() => {
        callbacks.current = { onClose, onLoadError }
    })

    // Open the native dialog on mount; unmounting removes it.
    useEffect(() => {
        const dialog = dialogRef.current
        if (!dialog.open) dialog.showModal()
        return () => {
            if (dialog.open) dialog.close()
        }
    }, [])

    // One GET per session (VIEW-1). `current` is the stale guard (VIEW-6): once this
    // instance is gone, neither a late success nor a late failure may act, and a
    // late failure must not call Overview's callbacks, which outlive this instance.
    useEffect(() => {
        let current = true
        getCropAllocation(clientId, forecastYear, cropId)
            .then(data => {
                if (current) setRows(data)
            })
            .catch(err => {
                if (!current) return
                callbacks.current.onClose()
                callbacks.current.onLoadError(err)
            })
        return () => {
            current = false
        }
    }, [clientId, forecastYear, cropId])

    // Esc: from edit it's Cancel, from view it closes the session; never while a write runs.
    const handleCancel = (event) => {
        event.preventDefault()
        if (isSystemBusy) return
        if (mode === 'edit') setMode('view')
        else onClose()
    }

    const bySource = rows === null ? null : groupRowsBySource(rows)
    const selectedSource = sources.find(source => source.id === selectedSourceId)
    const selectedRows = bySource?.get(selectedSourceId) ?? []
    const configured = selectedRows.length > 0     // existence of rows is the whole rule

    return (
        <dialog
            ref={dialogRef}
            onCancel={handleCancel}
            className="dialog dialog--crop-alloc"
            aria-labelledby="crop-alloc-title"
        >
            <div className="dialog-body">
                {/* header */}
                <header className="field-dialog__header">
                    <div className="field-dialog__title-row">
                        <h3 id="crop-alloc-title" className="dialog-title">
                            {cropName} — Monthly allocation
                        </h3>
                        {rows !== null && (
                            <span className="crop-alloc__mode-tag">{mode === 'edit' ? 'Edit' : 'View'}</span>
                        )}
                    </div>
                    <p className="field-dialog__context">
                        {clientName} · Forecast {forecastYear}
                    </p>
                </header>

                {rows === null ? (
                    // component-local loading: the view renders only after the GET succeeds
                    <div className="crop-alloc__loading" role="status">
                        <div className="spinner" aria-hidden="true" />
                        <span className="pending-label">Loading allocation…</span>
                    </div>
                ) : (
                    <>
                        {/* source tabs: local switching, no request (VIEW-3); locked while editing (EDIT-2) */}
                        <div className="crop-alloc__sources">
                            <span id="crop-alloc-sources-label" className="control__label">Financial source</span>
                            <div className="revision-group" role="group" aria-labelledby="crop-alloc-sources-label">
                                {sources.map(source => {
                                    const selected = source.id === selectedSourceId
                                    const sourceConfigured = bySource.has(source.id)
                                    return (
                                        <button
                                            key={source.id}
                                            type="button"
                                            className={selected ? 'revision-button revision-button--selected' : 'revision-button'}
                                            aria-pressed={selected}
                                            disabled={mode === 'edit'}
                                            onClick={() => setSelectedSourceId(source.id)}
                                        >
                                            {source.name}
                                            {!sourceConfigured && (
                                                <>
                                                    <span className="crop-alloc__tab-dot" aria-hidden="true" />
                                                    <span className="visually-hidden"> (not configured)</span>
                                                </>
                                            )}
                                        </button>
                                    )
                                })}
                            </div>
                        </div>

                        <section className="crop-alloc__section" aria-labelledby="crop-alloc-source-title">
                            <div className="crop-alloc__section-header">
                                <h4 id="crop-alloc-source-title" className="crop-alloc__source-title">
                                    {selectedSource?.name}
                                </h4>
                                {configured ? (
                                    <span className="crop-alloc__saved">
                                        Saved schedule · {METHOD_LABEL[allocationModeClassifier(selectedRows)]}
                                    </span>
                                ) : (
                                    <span className="missing-badge">Not configured</span>
                                )}
                            </div>

                            {mode === 'edit' ? (
                                <CropAllocationEditDialog
                                    cropName={cropName}
                                    sourceName={selectedSource?.name}
                                    rows={selectedRows}
                                    isSystemBusy={isSystemBusy}
                                    onCancel={() => setMode('view')}
                                    onSave={(payload) => onSave({ sourceId: selectedSourceId, ...payload })}
                                    onValidationError={onValidationError}
                                />
                            ) : (
                                <>
                                    {configured ? (
                                        <>
                                            <AllocationMonthGrid percs={monthlyPercs(selectedRows)} />
                                            <AllocationTotal total={selectedRows.reduce((sum, row) => sum + row.perc, 0)} />
                                        </>
                                    ) : (
                                        <div className="crop-alloc__empty">
                                            <CalendarPlus size={20} aria-hidden="true" />
                                            <p>No monthly allocation configured for this source.</p>
                                        </div>
                                    )}

                                    <div className="actions">
                                        <button
                                            type="button"
                                            className="btn btn-secondary"
                                            onClick={onClose}
                                            disabled={isSystemBusy}
                                        >
                                            Close
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-primary"
                                            onClick={() => setMode('edit')}
                                            disabled={isSystemBusy}
                                        >
                                            <Pencil size={14} aria-hidden="true" />
                                            {configured ? 'Edit allocation' : 'Configure allocation'}
                                        </button>
                                    </div>
                                </>
                            )}
                        </section>
                    </>
                )}
            </div>
        </dialog>
    )
}