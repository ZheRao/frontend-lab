// features/qbo-config/SourceField.jsx

import { Pencil } from "lucide-react"
import { formatValue } from "../helpers"

export function ActualField({ fiscal_year, actual, onSelect, readOnly }) {
    return (
        <button 
            type="button"
            className="value-field"
            disabled={readOnly}
        >
            <span className="value-field__label">
                Prior actual · {fiscal_year}
                <Pencil className="value-field__edit-icon" size={12} aria-hidden="true" />
            </span>
            <span className={actual ? "value-field__value" : "value-field__value value-field__value--missing"}>
                {actual ? `$${formatValue(actual.value)}` : '—'}
            </span>
            {readOnly && <span className="value-field__note">Edited in Rev 1</span>}
        </button>
    )
}

export function ConfigField({ forecast_year, config, onSelect }) {
    return (
        <button 
            type="button"
            className="value-field"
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