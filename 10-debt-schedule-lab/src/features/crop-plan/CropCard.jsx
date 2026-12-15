// features/crop-plan/CropCard.jsx

import { CalendarRange } from "lucide-react"
import { cardGroups } from "./sampleData"
import CropField from './CropField'

// numMissing: undefined = coverage not available (loading, failed, or a draft) → no badge
// onAllocationOpen / allocationDisabled: only used on persisted crops
function CropCard ({ crop, fields, categories, onFieldSelect, numMissing, onAllocationOpen, allocationDisabled }) {
    const isDraft = Object.keys(fields).length === 0
    const showMissing = numMissing !== undefined && numMissing > 0

    return (
        <section className="crop-card">
            <header className="crop-card__header">
                <h3 className="crop-card__name">{crop.name}</h3>
                {isDraft ? (
                    // drafts can't open allocation and show no badge (COV-3)
                    <span className="history-entry__badge">Draft</span>
                ): (
                    <div className="crop-card__actions">
                        {showMissing && (
                            <span className="missing-badge">
                                {`${numMissing} missing`}
                            </span>
                        )}
                        <button
                            type="button"
                            className="allocation-button allocation-button--lg"
                            onClick={onAllocationOpen}
                            disabled={allocationDisabled}
                        >
                            <CalendarRange size={16} aria-hidden="true" />
                            Allocation
                        </button>
                    </div>
                )}
            </header>

            {cardGroups.map((group) => (
                <section key={group.label} className="crop-card__group">
                    <h3 className="crop-card__group-title">{group.label}</h3>
                    <div className="crop-card__fields">
                        {group.keys.map((cat) => {
                            const catInfo = categories.find((category) => category.key === cat)
                            const fieldInfo = fields[cat] 
                            return (
                                <CropField 
                                    key={cat}
                                    label={catInfo.label}
                                    unit={catInfo.unit}
                                    field={fieldInfo}
                                    onSelect={() => onFieldSelect(crop, catInfo)}
                                />
                            )
                        })}
                    </div>
                </section>
            ))}
        </section>
    )
}

export default CropCard