# Lab 10 — Debt Schedule Configuration

**Status:** Complete  
**Closed:** 2026-12-23  
**Planned completion:** 2026-12-31

## Purpose

Implement the final standalone forecast configuration system: a non-revisioned debt schedule that records individual loans and their monthly cash payments, and translates them into the existing annual forecast configuration and monthly allocation contracts.

## Functional scope

- Select a client and forecast year through URL-driven context.
- Add, edit and delete individual loans, including source, name, optional memo, outstanding principal, annual interest rate and interest inclusion status.
- Configure twelve monthly payments in the client's fiscal-year order.
- Group loans by debt source, ordered by outstanding principal descending and then loan ID descending.
- Display total scheduled payments and unaccounted interest.
- Exclude the reserved computed interest source from user-selectable loan sources.

## Architecture and persistence

Loan metadata and monthly payments are stored separately in SQLite, with payments associated with their parent loan. Editing replaces the loan's payment schedule; deletion removes the loan and its associated payments.

Every successful mutation consolidates the affected client/year debt schedule into the existing QBO configuration and ordinary monthly allocation tables within the same transaction. Debt-owned derived records are reconstructed rather than incrementally adjusted. Zero-total sources do not require derived records.

For each source, annual scheduled payments are summed and monthly allocation percentages are computed from its monthly totals. When interest is excluded from scheduled payments, additional annual interest is calculated as outstanding principal multiplied by the annual percentage rate divided by 100. This amount is consolidated into the reserved interest source and allocated evenly across twelve months.

The debt schedule itself is non-revisioned. Its derived fixed configurations participate in the existing revision inheritance architecture, allowing the forecast engine to consume established configuration contracts without a separate loan-processing pipeline.

## Frontend behavior

- Shared add/edit dialog with isolated drafts and a separate delete confirmation dialog.
- Fiscal-order payment maps, with absent payments displayed as zero.
- Shared validation and mutation orchestration; zero payment months omitted from write payloads.
- Complete authoritative dataset returned by successful mutations, avoiding a redundant GET.
- Request sequencing, synchronous duplicate-write guard, current-scope checks and context-aware rendering.
- Draft preservation for correctable errors and authoritative refresh recovery for uncertain outcomes.
- Collapsible source groups and read-only loan cards.

## Verification

Manual application verification was completed before automated interaction testing. The final frontend interaction suite contains 37 passing tests, as reported at closure. Backend verification previously reported 70 service and 34 API tests passing; the ordering tests were subsequently updated and caught an actual missing `DESC` defect.

Coverage includes loading, stale reads, fiscal periods, source restrictions, mutation payloads, draft preservation, recovery, duplicate submissions, context changes, summary updates and delete confirmation. These are reported development results, not a fresh independent execution of the repository.

## Deferred enhancements

- Compact presentation for high-density loan groups: a representative client has 16 equipment loans. Retain cards for Phase 1 and evaluate tables or individual collapsible cards after specialist feedback.
- More detailed interest accrual, declining principal and interest payment timing. Phase 1 deliberately uses simple annual interest and even allocation.
- Additional concurrency hardening during PostgreSQL migration, including serialization of mutations and consolidation for the same client/year scope.
- Further asynchronous edge-case hardening where integration or operational evidence warrants it.

## Closure

Lab 10 completes the standalone configuration development phase. The next phase is forecast-engine integration, reconciliation against the reference financial model, presentation integration and cloud migration. These activities are platform integration work rather than additional standalone configuration labs.