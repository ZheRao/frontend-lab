// features/debt-schedule/LoanCard.jsx

import { MONTH_ABBR } from "../config"
import { expandOrderedPayments } from "./helpers.js"

const money = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" })
const percent = new Intl.NumberFormat("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Calendar year of a month in forecast year N, given the fiscal year end (1–12).
// Months after the year end belong to N - 1; with a December year end, all belong to N.
const calendarYear = (month_id, fiscal_year_end, forecast_year) =>
    month_id > fiscal_year_end ? forecast_year - 1 : forecast_year

export function LoanCard({ loan, fiscalYearEnd, forecastYear, onEdit, disabled }) {
    // Map of month_id -> amount, in fiscal order, with 0 for months without a payment
    const orderedPayments = expandOrderedPayments({
        fiscal_year_end: fiscalYearEnd,
        payments: loan.payments
    })

    return (
        <article className="loan-card">

            {/* row 1: name + memo, pencil on the right */}
            <div className="loan-card__head">
                <div className="loan-card__identity">
                    <h3 className="loan-card__name">{loan.loan_name}</h3>
                    {loan.memo && (
                        <p className="loan-card__memo">{loan.memo}</p>
                    )}
                </div>
                <button
                    type="button"
                    className="loan-card__edit"
                    aria-label={`Edit ${loan.loan_name}`}
                    onClick={() => onEdit(loan)}
                    disabled={disabled}
                >
                    <svg className="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M4 20h4L19 9l-4-4L4 16v4z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                    </svg>
                </button>
            </div>

            {/* row 2: principal, interest included, rate */}
            <div className="loan-card__facts">
                <div className="loan-card__fact">
                    <span className="loan-card__fact-label">Principal outstanding</span>
                    <span className="loan-card__fact-value">{money.format(loan.principal_outstanding)}</span>
                </div>
                <div className="loan-card__fact">
                    <span className="loan-card__fact-label">Interest included</span>
                    <span className="loan-card__fact-value">{loan.interest_included ? 'Yes' : 'No'}</span>
                </div>
                <div className="loan-card__fact">
                    <span className="loan-card__fact-label">Interest rate</span>
                    <span className="loan-card__fact-value">{percent.format(loan.interest_rate)}%</span>
                </div>
            </div>

            {/* section 3: twelve months in fiscal order */}
            <div className="month-grid">
                {Array.from(orderedPayments.entries()).map(([month_id, amount]) => (
                    <div
                        key={month_id}
                        className={amount > 0 ? "month-tile month-tile--paid" : "month-tile"}
                    >
                        <span className="month-tile__label">
                            {MONTH_ABBR[String(month_id)]} {calendarYear(month_id, fiscalYearEnd, forecastYear)}
                        </span>
                        <span className="month-tile__amount">{money.format(amount)}</span>
                    </div>
                ))}
            </div>

        </article>
    )
}
