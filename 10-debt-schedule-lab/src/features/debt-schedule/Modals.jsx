// features/debt-schedule/Modals.jsx

import { useState, useRef, useEffect } from "react"

import { MONTH_ABBR } from "../config"

const initializeDraft = (action, context) => {
    const isEdit = action === 'edit'

    return {
        client_id: context.client.id,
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
        consolidated_month_amount: new Map(context.consolidated_month_amount)
    }
}

export function EditModal({ open, action, onCancel, onSubmit, context, sources, isBusy }) {
    const [draft, setDraft] = useState(null)    // {client, forecast_year, source_id, loan_name, memo, principal_outstanding, interest_rate, interest_included, consolidated_month_amount}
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

    console.log(draft)

    return (
        <dialog ref={dialogRef} onClose={onCancel} className="dialog dialog--xwide">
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
                                {action === 'edit' ? 'Edit Loan' : 'Crate Loan'}
                            </h3>
                            <p className='field_dialog__context'>
                                {context?.client.name} · {`Forecast ${context?.forecast_year}`}
                            </p>
                        </div>
                    </header>

                    {/* drafts - exclude monthly payments */}
                    <div>
                        {/* choose source */}
                        <div className="control">
                            <label htmlFor="source" className="control__label">Source</label>
                            <select 
                                id="source"
                                className="control__select"
                                value={draft.source_id ?? ""}
                                onChange={ e => setDraft( prev => ({...prev, source_id: Number(e.target.value)}) ) }
                                disabled={isBusy}
                            >
                                <option value="" disabled>Please select a source for the loan entry</option>
                                {sources.map( s => (
                                    <option key={s.id} value={s.id}
                                    >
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
                                className="input"
                                rows={2}
                                value={draft.memo ?? ''}
                                disabled={isBusy}
                                onChange={ e => setDraft( prev => ({...prev, memo: e.target.value}) ) }
                            />
                        </label>

                        {/* principal outstanding and annual interest rate */}
                        <div>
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
                        <fieldset>
                            <legend>Interest included in scheduled payments?</legend>

                            <label>
                                <input 
                                    type="radio"
                                    checked={draft.interest_included === true}
                                    onChange={() => setDraft( prev => ({...prev, interest_included: true}) )}
                                />
                                Yes
                            </label>

                            <label>
                                <input 
                                    type="radio"
                                    checked={draft.interest_included === false}
                                    onChange={() => setDraft( prev => ({...prev, interest_included: false}) )}
                                />
                                No
                            </label>
                        </fieldset>

                        {/* scheduled payments */}
                    </div>
                </form>
            )}
        </dialog>
    )
}