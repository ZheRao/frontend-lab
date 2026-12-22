// features/debt-schedule/helpers.js

import { MONTH_ABBR } from "../config"

export function initializeOrderedPayments(fiscal_year_end) {
    const orderedMap = new Map()
    for (let i = fiscal_year_end+1; i <= fiscal_year_end+12; i++) {
        orderedMap.set(i%12 || 12, 0)
    }
    return orderedMap
}

export function expandOrderedPayments({ fiscal_year_end, payments }) {
    const orderedMap = initializeOrderedPayments(fiscal_year_end)
    for (const [month, amount] of payments) {
        const monthNum = Number(month)
        orderedMap.set(monthNum, amount)
    }
    return orderedMap
}