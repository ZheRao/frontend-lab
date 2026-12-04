// features/qbo-config/CategoryCard.jsx

import { ChevronRight, CalendarRange } from "lucide-react"
import { ActualField, ConfigField } from "./SourceField"

function CategoryCard ({ sources_keyed, cf_categories_keyed, resolved_data, current_revision_id, revisions_keyed_order, onFieldSelect, forecast_year }) {
    const isRev1 = current_revision_id === revisions_keyed_order["1"]?.id

    return (
        <div className="qbo-categories">
            {/* iterate over all categories in resolve_data */}
            {Object.entries(resolved_data).map(([cat_id, sources]) => {
                const count = Object.keys(sources).length
                return (
                    // <details> gives open/close, keyboard support and aria-expanded for free
                    <details key={cat_id} className="qbo-category" open>
                        {/* collapsible category */}
                        <summary className="qbo-category__summary">
                            <ChevronRight className="qbo-category__chevron" size={16} aria-hidden="true" />
                            <h3 className="qbo-category__title">{cf_categories_keyed[cat_id].name}</h3>
                            <span className="qbo-category__count">
                                {count} {count === 1 ? "source" : "sources"}
                            </span>
                        </summary>

                        {/* iterate over all sources inside the category */}
                        <div className="qbo-category__body">
                            {Object.entries(sources).map(([s_id, data]) => (
                                <section key={s_id} className="qbo-source">
                                    <div className="qbo-source__header">
                                        <h4 className="qbo-source__name">{sources_keyed[s_id].name}</h4>
                                        {isRev1 && (
                                            <button type="button" className="qbo-source__allocation">
                                                <CalendarRange size={14} aria-hidden="true" />
                                                Allocation
                                            </button>
                                        )}
                                    </div>
                                    
                                    <div className="qbo-source__fields">
                                        {/* prior year actuals */}
                                        <ActualField
                                            fiscal_year={forecast_year-1}
                                            actual={data["actuals"]}
                                            readOnly={!isRev1}
                                        />
                                        {/* current year projects */}
                                        <ConfigField
                                            forecast_year={forecast_year}
                                            config={data["configs"]}
                                        />
                                    </div>
                                </section>
                            ))}
                        </div>

                    </details>
                )
            })}
        </div>
    )
}

export default CategoryCard