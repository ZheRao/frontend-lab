// features/crop-plan/CropAllocationEditDialog.jsx
//
// The edit body of a crop allocation session. It renders inside the <dialog>
// owned by CropAllocationDialog, so view and edit are never visible together.
//
// Owns: the draft (one slot per method), the Even / Spread / Manual mechanics,
// Apply to all crops, draft validation and payload construction.
// Does not own: the PUT, coverage refresh or HTTP outcome handling (Overview).
//
// It mounts when an edit session starts and unmounts on Cancel or on session
// close, so the draft and Apply to all crops always start fresh (EDIT-3).

import { useState } from 'react'
import { Check } from 'lucide-react'
import {
    MONTHS,
    allocationStatus,
    buildAllocationPayload,
    draftMonthlyPercs,
    formatPercent,
    initialAllocationDraft,
} from '../monthly-allocation/allocationHelpers'

const ALLOCATION_METHODS = [
    { key: 'even', label: 'Even' },
    { key: 'spread', label: 'Spread' },
    { key: 'manual', label: 'Manual' },
]


// ---------- shared parts (also used by the view) ----------

// 12 read-only month cells. Zero months are greyed out.
export function AllocationMonthGrid({ percs }) {
    return (
        <ul className="crop-alloc__grid" aria-label="Monthly percentages">
            {MONTHS.map((name, i) => (
                <li
                    key={name}
                    className={percs[i] === 0 ? 'crop-alloc__cell crop-alloc__cell--zero' : 'crop-alloc__cell'}
                >
                    <span className="crop-alloc__cell-label">{name}</span>
                    <span className="crop-alloc__cell-value">{formatPercent(percs[i])}</span>
                </li>
            ))}
        </ul>
    )
}

// Total row. With `withStatus`, the value is coloured by under / complete / over.
export function AllocationTotal({ total, withStatus = false }) {
    const className = withStatus
        ? `crop-alloc__total crop-alloc__total--${allocationStatus(total)}`
        : 'crop-alloc__total'
    return (
        <div className={className}>
            <span className="crop-alloc__total-label">Total allocation</span>
            <span className="crop-alloc__total-value" role="status">{formatPercent(total)}</span>
        </div>
    )
}


// ---------- edit body ----------

export function CropAllocationEditDialog({
    cropName,
    sourceName,
    rows,                 // the selected source's loaded rows ([] when unconfigured)
    isSystemBusy,
    onCancel,             // back to the view, same source, no GET (EDIT-12)
    onSave,               // ({ applyToAll, month_ids, percs }) → Overview's PUT handler
    onValidationError,    // (message) → Overview shows it with return-to-edit (EDIT-7)
}) {
    // Built once per edit session; each method keeps its own draft until Cancel or close
    const [draft, setDraft] = useState(() => initialAllocationDraft(rows))
    const [applyToAll, setApplyToAll] = useState(false)

    const percs = draftMonthlyPercs(draft)
    const total = percs.reduce((sum, perc) => sum + perc, 0)

    const setMethod = (mode) => setDraft(prev => ({ ...prev, mode }))
    const toggleMonth = (i) => setDraft(prev => ({
        ...prev,
        spread: prev.spread.map((on, j) => (j === i ? !on : on)),
    }))
    const setManual = (i, text) => setDraft(prev => ({
        ...prev,
        manual: prev.manual.map((value, j) => (j === i ? text : value)),
    }))

    const handleSubmit = (event) => {
        event.preventDefault()
        if (isSystemBusy) return
        const result = buildAllocationPayload(draft)
        if (result.error) {
            onValidationError(result.error)   // no request is sent; the draft stays
            return
        }
        onSave({ applyToAll, month_ids: result.month_ids, percs: result.percs })
    }

    return (
        <form className="crop-alloc__edit" onSubmit={handleSubmit}>
            {/* method selector */}
            <div className="revision-group" role="group" aria-label="Allocation method">
                {ALLOCATION_METHODS.map(m => {
                    const selected = draft.mode === m.key
                    return (
                        <button
                            key={m.key}
                            type="button"
                            className={selected ? 'revision-button revision-button--selected' : 'revision-button'}
                            aria-pressed={selected}
                            disabled={isSystemBusy}
                            onClick={() => setMethod(m.key)}
                        >
                            {m.label}
                        </button>
                    )
                })}
            </div>

            {/* one grid, three behaviours */}
            {draft.mode === 'even' && <AllocationMonthGrid percs={percs} />}

            {draft.mode === 'spread' && (
                <div className="crop-alloc__grid" role="group" aria-label="Months">
                    {MONTHS.map((name, i) => {
                        const on = draft.spread[i]
                        return (
                            <button
                                key={name}
                                type="button"
                                className={on ? 'crop-alloc__cell crop-alloc__cell--toggle crop-alloc__cell--on' : 'crop-alloc__cell crop-alloc__cell--toggle'}
                                aria-pressed={on}
                                disabled={isSystemBusy}
                                onClick={() => toggleMonth(i)}
                            >
                                <span className="crop-alloc__cell-label">{name}</span>
                                <span className="crop-alloc__cell-value">
                                    <span className="crop-alloc__check" aria-hidden="true">
                                        {on && <Check size={12} strokeWidth={3} />}
                                    </span>
                                    {formatPercent(percs[i])}
                                </span>
                            </button>
                        )
                    })}
                </div>
            )}

            {draft.mode === 'manual' && (
                <div className="crop-alloc__grid">
                    {MONTHS.map((name, i) => (
                        <label key={name} className="crop-alloc__cell">
                            <span className="crop-alloc__cell-label">{name} (%)</span>
                            <input
                                className="input crop-alloc__input"
                                inputMode="decimal"
                                placeholder="0"
                                value={draft.manual[i]}
                                disabled={isSystemBusy}
                                onChange={(event) => setManual(i, event.target.value)}
                            />
                        </label>
                    ))}
                </div>
            )}

            <AllocationTotal total={total} withStatus />

            {/* scope */}
            <div className="crop-alloc__scope">
                <label className="crop-alloc__apply">
                    <input
                        type="checkbox"
                        className="crop-alloc__apply-check"
                        checked={applyToAll}
                        disabled={isSystemBusy}
                        onChange={(event) => setApplyToAll(event.target.checked)}
                    />
                    Apply this schedule to all crops
                </label>

                {/* exactly what Save replaces (EDIT-4) */}
                <p className="crop-alloc__replace">
                    {applyToAll
                        ? `Saving replaces the ${sourceName} schedule for every crop in this client and forecast year.`
                        : `Saving replaces ${cropName}'s ${sourceName} schedule.`}
                    {' '}The schedule applies to every revision.
                </p>
            </div>

            <div className="actions">
                <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={isSystemBusy}>
                    Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={isSystemBusy}>
                    Save
                </button>
            </div>
        </form>
    )
}