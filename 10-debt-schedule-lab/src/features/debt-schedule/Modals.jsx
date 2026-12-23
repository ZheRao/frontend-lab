// features/debt-schedule/Modals.jsx

import { useState, useRef, useEffect } from "react"

import { MONTH_ABBR } from "../config"

import { formatValue } from "../helpers"

const money = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" })

const initializeDraft = (action, context) => {
    const isEdit = action === 'edit'

    return {
        client_id: context.client.id,
        fiscal_year_end: context.client.fiscal_year_end,
        forecast_year: context.forecast_year,
        source_id: isEdit ? context.source_id : null,
        loan_name: isEdit ? context.loan_name : '',
        memo: isEdit ? context.memo : null,
        principal_outstanding: isEdit
            ? context.principal_outstanding : '',
        interest_rate: isEdit
            ? context.interest_rate : '',
        interest_included: isEdit
            ? context.interest_included : true,    
        consolidated_month_amount: new Map(context.consolidated_month_amount),
        loan_id: isEdit ? context.loan_id : null
    }
}

// Sum of the draft's month inputs, for display only. Blank or non-numeric inputs count as 0.
const draftTotal = (monthAmounts) => {
    let total = 0
    for (const amount of monthAmounts.values()) {
        const value = Number(amount)
        if (Number.isFinite(value)) total += value
    }
    return total
}

export function EditModal({ open, action, onCancel, onSubmit, context, sources, isBusy }) {
    const [draft, setDraft] = useState(null)    // {client_id, fiscal_year_end, forecast_year, source_id, loan_name, memo, principal_outstanding, interest_rate, interest_included, consolidated_month_amount}
    const dialogRef = useRef(null)

    useEffect(() => {
        const dialog = dialogRef.current
        if (open) {
            if (!dialog.open) {
                setDraft(initializeDraft(action, context))
                dialog.showModal()
            }
        } else {
            if (dialog.open) {
                dialog.close()
            }
            setDraft(null)
        }
    }, [open, action, context])

    const isEdit = action === 'edit'

    return (
        <dialog ref={dialogRef} onClose={onCancel} className="dialog dialog--xwide loan-dialog">
            {draft !== null && (
                <form
                    className="dialog-body"
                    onSubmit={ event => {
                        event.preventDefault()
                        onSubmit(draft)
                    } }
                >
                    {/* title and meta data */}
                    <header className="field-dialog__header">
                        <div className="field-dialog__title-row">
                            <h3 className="dialog-title">
                                {isEdit ? 'Edit loan' : 'Add loan'}
                            </h3>
                            <p className="field-dialog__context">
                                {context?.client.name} · {`Forecast ${context?.forecast_year}`}
                            </p>
                        </div>
                    </header>

                    {/* loan fields (everything except payments) */}
                    <div className="loan-dialog__section">
                        {/* source */}
                        <div className="control">
                            <label htmlFor="source" className="control__label">Source</label>
                            <select
                                id="source"
                                className="control__select"
                                value={draft.source_id ?? ""}
                                onChange={ e => setDraft( prev => ({...prev, source_id: Number(e.target.value)}) ) }
                                disabled={isBusy}
                            >
                                <option value="" disabled>Select a source</option>
                                {sources.map( s => (
                                    <option key={s.id} value={s.id}>
                                        {s.name}
                                    </option>
                                ) )}
                            </select>
                        </div>

                        {/* loan name */}
                        <label className="field">
                            Loan name
                            <input
                                className="input"
                                inputMode="text"
                                value={draft.loan_name}
                                disabled={isBusy}
                                onChange={ e => setDraft( prev => ({...prev, loan_name: e.target.value}) ) }
                            />
                        </label>

                        {/* memo */}
                        <label className="field">
                            Memo (optional)
                            <textarea
                                className="input textarea"
                                rows={2}
                                value={draft.memo ?? ''}
                                disabled={isBusy}
                                onChange={ e => setDraft( prev => ({...prev, memo: e.target.value}) ) }
                            />
                        </label>

                        {/* principal outstanding and annual interest rate */}
                        <div className="loan-dialog__pair">
                            <label className="field">
                                Principal outstanding ($)
                                <input
                                    className="input"
                                    inputMode="decimal"
                                    value={draft.principal_outstanding ?? ''}
                                    disabled={isBusy}
                                    onChange={ e => setDraft( prev => ({...prev, principal_outstanding: e.target.value}) ) }
                                />
                            </label>
                            <label className="field">
                                Annual interest rate (%)
                                <input
                                    className="input"
                                    inputMode="decimal"
                                    value={draft.interest_rate ?? ''}
                                    disabled={isBusy}
                                    onChange={ e => setDraft( prev => ({...prev, interest_rate: e.target.value}) ) }
                                />
                            </label>
                        </div>

                        {/* interest included? */}
                        <fieldset className="loan-dialog__choice">
                            <legend>Interest included in scheduled payments?</legend>

                            <label className="loan-dialog__radio">
                                <input
                                    type="radio"
                                    name="interest_included"
                                    checked={draft.interest_included === true}
                                    onChange={() => setDraft( prev => ({...prev, interest_included: true}) )}
                                    disabled={isBusy}
                                />
                                Yes
                            </label>

                            <label className="loan-dialog__radio">
                                <input
                                    type="radio"
                                    name="interest_included"
                                    checked={draft.interest_included === false}
                                    onChange={() => setDraft( prev => ({...prev, interest_included: false}) )}
                                    disabled={isBusy}
                                />
                                No
                            </label>
                        </fieldset>
                    </div>
                    {/* ↑ loan-dialog__section closes here, so payments sit outside it */}

                    {/* scheduled payments */}
                    <div className="loan-dialog__payments">
                        <div className="loan-dialog__payments-head">
                            <h4 className="loan-dialog__payments-title">Scheduled payments</h4>
                            <span className="loan-dialog__total">
                                {money.format(draftTotal(draft.consolidated_month_amount))}
                            </span>
                        </div>

                        <div className="month-grid">
                            {Array.from(draft.consolidated_month_amount.entries()).map(([month_id, amount]) => (
                                <label key={month_id} className="loan-dialog__month">
                                    {MONTH_ABBR[String(month_id)]} {month_id > draft.fiscal_year_end ? draft.forecast_year - 1 : draft.forecast_year}
                                    <input
                                        className="input"
                                        inputMode="decimal"
                                        value={amount}
                                        disabled={isBusy}
                                        onChange={ e => setDraft( prev => {
                                            const next = new Map(prev.consolidated_month_amount)
                                            next.set(month_id, e.target.value)

                                            return {
                                                ...prev,
                                                consolidated_month_amount: next
                                            }
                                        } ) }
                                    />
                                </label>
                            ))}
                        </div>
                    </div>

                    {/* footer: Delete left (edit only), Cancel + Save right */}
                    <div className="loan-dialog__footer">
                        <div className="actions">
                            <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={isBusy}>
                                Cancel
                            </button>
                            <button type="submit" className="btn btn-primary" disabled={isBusy}>
                                {isEdit ? 'Save changes' : 'Add loan'}
                            </button>
                        </div>
                    </div>
                </form>
            )}
        </dialog>
    )
}

export function DeleteLoanModal({ open, loan, onConfirm, onClose, isBusy}){
    const dialogRef = useRef(null)

    useEffect(()=> {
        const dialog = dialogRef.current 
        if (open) {
            if (!dialog.open) dialog.showModal()
        } else {
            if (dialog.open) dialog.close()
        }
    }, [open])

    return (
        <dialog ref={dialogRef} onClose={onClose} className="dialog dialog--danger"
            onCancel={(event) => {
                if (isBusy) event.preventDefault()
            }}
        >
            <form 
                className="dialog-body"
                onSubmit={(e) => {
                    e.preventDefault()
                    onConfirm()
                }} 
            >
                <h3 className="dialog-title">Delete Loan?</h3>
                <p className="highlight-box">{loan.loan_name} · ${formatValue(loan.principal_outstanding)}</p>
                <p className="dialog-text">This loan will be permanently removed.</p>
                <div className="actions">
                    <button 
                        type="button" className="btn btn-secondary" autoFocus
                        onClick={()=>dialogRef.current.close()}
                        disabled={isBusy}
                    >
                        Cancel
                    </button>
                    <button type="submit" className="btn btn-danger" disabled={isBusy}>
                        {isBusy ? 'Deleting...' : 'Delete'}
                    </button>
                </div>
            </form>
        </dialog>
    )
} 