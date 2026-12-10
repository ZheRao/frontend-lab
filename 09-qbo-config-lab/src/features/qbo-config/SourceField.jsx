// features/qbo-config/SourceField.jsx

import { Pencil, Lock } from "lucide-react"
import { formatValue } from "../helpers"

export function ActualField({ fiscal_year, actual, onSelect, readOnly, s_id, cat_id }) {
    return (
        <button 
            type="button"
            className="value-field"
            disabled={readOnly}
            onClick={()=>onSelect({
                type: 'qbo-actual',
                source_id: s_id,
                cf_category_id: cat_id
            })}
        >
            <span className="value-field__label">
                Prior actual · {fiscal_year}
                <Pencil className="value-field__edit-icon" size={12} aria-hidden="true" />
            </span>
            <span className={actual ? "value-field__value" : "value-field__value value-field__value--missing"}>
                {actual ? `$${formatValue(actual.value)}` : '—'}
            </span>
            {readOnly && (
                <span className="value-field__badge value-field__badge--lock">
                    <Lock size={11} aria-hidden="true" />
                    Rev 1 only
                </span>
            )}
        </button>
    )
}

export function ConfigField({ forecast_year, config, onSelect, s_id, cat_id }) {
    return (
        <button 
            type="button"
            className="value-field"
            onClick={()=>onSelect({
                type: 'qbo-config',
                source_id: s_id,
                cf_category_id: cat_id
            })}
        >
            <span className="value-field__label">
                Projection · {forecast_year}
                {config && (
                    <span
                        className={config.is_inherited ? "indicator indicator--inherited" : "indicator indicator--local"}
                        aria-hidden="true"
                    />
                )}
                <Pencil className="value-field__edit-icon" size={12} aria-hidden="true" />
            </span>
            <span className={config ? "value-field__value" : "value-field__value value-field__value--missing"}>
                {config ? `$${formatValue(config.projected_value)}` : '—'}
            </span>
            <span>
                {config && (
                    <span className="value-field__badge">
                        {config.method === 'derived' ? `Derived · +${config.perc_change}%` : 'Fixed · new'}
                    </span>
                )}
            </span>
        </button>
    )
}