# Lab 09 — QBO Configuration and Crop-Specific Monthly Allocation

## 1. Purpose

This lab implements a full-stack configuration system for financial inputs to the Strata forecasting engine. Advisors can configure prior-year actuals, derive annual projections through percentage adjustments or explicitly define fixed values, and distribute projected amounts across the months of a forecast year.

The lab also extends the Crop Plan Configuration system to support independent monthly allocation schedules for crop-specific financial sources, including the ability to apply a schedule across all persisted crops within a client and forecast year.

The lab extends the architectural and reliability patterns established in the Client Management and Crop Plan Configuration experiments to a more complex configuration domain involving multiple related datasets, revision-aware projections, non-revisioned monthly allocation schedules, and independent data retrieval lifecycles.

### Focused engineering questions

- How can multiple related financial configuration datasets be coordinated through frontend workflows while preserving contextual integrity, projection correctness, and reliable mutation outcomes?
- How can crop-specific financial allocations be integrated into an existing configuration system without introducing unnecessary coupling between independent datasets?
- How can implementation responsibilities be delegated while retaining human ownership of architectural decisions, behavioral contracts, and reliability verification?

## 2. Implemented capabilities

### QBO Configuration

- Client, forecast year, and revision selection.
- Financial sources grouped by cash flow category.
- Batch initialization of financial sources and their associated configuration records.
- Prior-year actuals viewing, editing, and historical traceability.
- Derived and fixed annual projections, with revision-aware resolution and configuration history.
- On-demand monthly allocation viewing and editing for ordinary, non-crop-specific financial sources.
- Even, selected-month, and manual allocation modes.
- Explicit loading, validation, mutation, refresh, and recovery behavior.

### Crop-Specific Monthly Allocation

- Integration of monthly allocation entry points into existing crop cards.
- Independent allocation schedules for seven financial sources per crop.
- Allocation coverage indicators identifying the number of unconfigured financial sources.
- On-demand retrieval of all allocation schedules belonging to a selected crop.
- Source-level navigation within a single allocation dialog.
- Even, selected-month, and manual allocation modes.
- Individual crop allocation replacement.
- Atomic replacement of a selected financial source's schedule across all targeted persisted crops.
- Allocation viewing and editing across all forecast revisions.
- Independent, non-blocking allocation coverage retrieval.
- Integration with existing crop plan mutation orchestration and error recovery mechanisms.

### Verification

- Automated backend and API adapter tests.
- Frontend interaction tests covering both configuration systems.
- Regression testing of existing Crop Plan Configuration behavior.
- Manual integration walkthroughs and human review of delegated implementation.

## 3. Domain contracts

### Prior-year actuals

Actuals belong to a client, fiscal year, and financial source. The fiscal year is the forecast year minus one. Actuals are shared across forecast revisions, maintained through append-only records, and editable only in revision 1. The latest record is resolved by record ID.

### Annual projections

Projection configurations belong to a client, forecast year, financial source, and revision. Configuration records are append-only.

A projection may be derived from the prior-year actual using a percentage adjustment:

```text
projected_value = prior_actual × (1 + perc_change / 100)
```

Alternatively, a fixed value may be explicitly configured. Zero is a valid fixed value and must not be interpreted as a missing configuration.

Revision resolution considers eligible configurations up to the selected revision, using revision order and record ID to establish precedence. Fixed-value override and persistence rules are part of the domain contract and must be preserved by the resolver. The interface distinguishes inherited configurations from configurations saved in the selected revision.

### Monthly allocation — common contracts

Both ordinary and crop-specific monthly allocation workflows support three allocation modes.

| Mode | Behavior |
| --- | --- |
| Even | Distribute 100% across all twelve months. |
| Spread | Distribute 100% equally across selected months. |
| Manual | Accept individually configured monthly percentages. |

The allocation mode is inferred from persisted percentages rather than stored as a separate attribute. Equal percentages alone do not imply an even or spread schedule: the total must also satisfy the applicable balance rule.

Percentages retain full available precision during computation and submission. Balance is evaluated using a tolerance of 0.01 percentage points. Monetary amounts, where displayed, are rounded for presentation only.

Manual allocation permits under- and over-allocation. An informational message in the editing dialog identifies an imbalanced total without blocking submission solely because the total differs from 100%.

The payload builder treats blank inputs as zero, omits zero-valued months, requires at least one nonzero month, and validates individual percentages within the range 0–100.

Saving replaces the entire schedule rather than appending a new revision.

### Ordinary monthly allocation

An ordinary monthly allocation schedule belongs to a client, forecast year, and financial source.

It is shared across revisions and editable only in revision 1. Displayed monetary amounts use the annual projection resolved for the currently selected revision.

### Crop-specific monthly allocation

A crop-specific monthly allocation schedule belongs to a client, forecast year, crop, and financial source.

```text
client_id + forecast_year + crop_id + source_id
```

Each crop maintains independent allocation schedules for seven financial sources:

| Financial source | Annual calculation basis |
| --- | --- |
| Current production | Current acres × yield per acre × unit price |
| Prior inventory | Prior inventory quantity × prior unit price |
| Chemical | Current acres × chemical cost per acre |
| Fertilizer | Current acres × fertilizer cost per acre |
| Fuel | Current acres × fuel cost per acre |
| Rent | Current acres × rent cost per acre |
| Seed | Current acres × seed cost per acre |

The annual calculation basis describes the intended relationship between crop plan inputs and financial outputs. Forecast engine execution is outside the scope of this lab.

Monthly percentages are applied directly to the corresponding annual financial amount. No additional sales proportion or allocation multiplier is introduced.

Unlike ordinary monthly allocation, crop-specific schedules can be viewed and edited in every forecast revision. The schedules themselves remain non-revisioned and are shared across revisions.

The allocation dialog presents percentages and allocation totals without displaying revision-dependent monetary projections.

### Individual and all-crop allocation

Each crop owns its persisted schedules independently. No shared default schedule, inheritance mechanism, or cross-crop resolution rule is introduced.

The **Apply this schedule to all crops** option changes the scope of a mutation rather than introducing a separate configuration resource.

- An individual mutation replaces one financial source's schedule for one crop.
- An all-crop mutation replaces the same financial source's schedule for every crop explicitly included in the request.
- The frontend supplies the target crop IDs.
- Draft crops are excluded from the target set.
- Batch replacement is performed atomically.
- Other financial sources remain unaffected.
- Subsequent individual edits can establish crop-specific exceptions.

### Allocation coverage

Coverage represents the existence of persisted monthly allocation schedules, independently of the financial amounts associated with those schedules.

A persisted crop is expected to have allocation schedules for all seven financial sources, including sources whose current annual financial amount is zero.

The coverage endpoint returns distinct crop and financial source combinations for the selected client and forecast year.

The frontend derives the number of missing schedules for each persisted crop from these combinations.

- A crop with no configured schedules has seven missing allocations.
- A fully configured crop has no missing-allocation badge.
- Draft crops have no allocation entry point or coverage badge.
- An unavailable coverage dataset is distinguished from a successfully retrieved empty dataset.
- Missing allocation schedules are not automatically initialized.
- Zero-total schedules are not treated as valid configured schedules.

Coverage indicates configuration completeness, not financial correctness or forecast execution readiness.

Missing allocation schedules do not block forecast execution under the Phase 1 domain policy.

## 4. Architecture and implementation patterns

### QBO data retrieval and resolution

Reference catalogs are loaded before dependent page data. Prior-year actuals and projection configurations are retrieved for the selected client and forecast year. Actuals are resolved independently of the selected revision; projection resolution incorporates the selected revision and resolved actuals.

Pure resolver functions and memoized derived data separate persisted records from the presentation model. Changing the selected revision does not require recomputing the actuals resolver when its inputs remain unchanged.

Monthly allocation schedules are retrieved on demand. No cross-session allocation cache is maintained, avoiding additional stale-data management responsibilities for a relatively small retrieval cost.

### QBO dialog orchestration

`Overview` owns request orchestration, processing context, mutation outcomes, and dialog transitions. Presentation components receive the data and callbacks required for their specific responsibilities.

The ordinary monthly allocation workflow uses a shared `processingBranch` type, `monthly-allocation`, with explicit `view` and `edit` modes:

```text
Open allocation → GET → View
                         ↓
                        Edit
                         ├── Cancel → View
                         └── Save → PUT → Refresh page data → Close session
```

View-to-edit and cancel transitions reuse the schedule retrieved within the active session. Reopening the allocation dialog after closing it triggers a new GET.

The edit dialog maintains a local draft with independent spread and manual inputs. Derived percentages are computed rather than independently synchronized in state.

Pure helpers initialize the draft, classify allocation modes, calculate totals, determine allocation status, and construct validated mutation payloads.

### Independent crop plan and coverage retrieval

Crop plan records and allocation coverage are maintained as independent frontend datasets.

Both datasets depend on the selected client and forecast year, but neither requires successful retrieval of the other.

Separate effects initiate their retrieval when the relevant context changes:

```text
Client / forecast year changes
    ├── Refresh crop plan
    │     └── Resolve crop cards and field values
    │
    └── Refresh allocation coverage
          └── Resolve missing-allocation indicators
```

Each retrieval mechanism maintains its own read generation counter and dataset context.

Allocation coverage retrieval does not modify the global system loading state. A failed coverage request hides the coverage badges and presents an informational message without preventing crop plan configuration or allocation editing.

Revision-only changes do not trigger either dataset's retrieval.

The independent retrieval design also permits mutation-specific refresh behavior:

| Operation | Crop plan refresh | Coverage refresh |
| --- | --- | --- |
| Client or forecast year change | Yes | Yes |
| Revision change | No | No |
| Crop field mutation | Yes | No |
| Crop allocation mutation | No | Yes |
| Coverage recovery | No | Yes |

A newly persisted crop can be evaluated against the existing coverage dataset without requiring another coverage request.

### Crop allocation session architecture

The Crop Plan `Overview` owns the allocation session identity, global mutation orchestration, error recovery, and coverage retrieval.

The allocation dialog owns the session-local schedule retrieval, selected financial source, and view/edit mode.

The edit form owns editable draft values, allocation mode selection, mutation scope selection, and payload construction.

```text
Crop Plan Overview
    ├── CropCard
    │     └── Allocation entry point
    │
    └── CropAllocationDialog
          ├── Session-local schedule retrieval
          ├── Financial source selection
          ├── Allocation view
          └── Allocation edit form
```

A single dialog shell conditionally renders the view or edit content. This preserves the allocation session and selected financial source without requiring separate modal lifecycles.

All financial source schedules for the selected crop are retrieved together and grouped by source ID. Switching between sources requires no additional network request.

The session is closed when the relevant page context changes. Reopening it creates a fresh retrieval lifecycle.

### Shared mutation orchestration

Crop-specific allocation mutations reuse the existing Crop Plan `runWrite` mechanism rather than introducing a separate mutation coordinator.

The recovery classification determines which dataset is refreshed following a successful mutation.

```text
runWrite
    ├── Acquire request lock
    ├── Execute mutation
    ├── Evaluate request and context validity
    ├── Refresh affected dataset
    ├── Classify mutation / refresh outcome
    └── Release request lock
```

Crop field mutations refresh crop plan records. Crop allocation mutations refresh allocation coverage and close the allocation session.

A confirmed successful mutation followed by a failed refresh remains distinct from a mutation whose outcome is unknown.

Recovery performs retrieval rather than automatically repeating a mutation.

### Reliability mechanisms

- Catalog readiness gates dependent data retrieval.
- Independent read generation counters distinguish current responses from superseded responses.
- Context guards associate retrieved data with the correct client, forecast year, source, crop, and applicable revision context.
- Strict identity comparisons require consistent identifier types at component boundaries.
- Busy-state and request-lock safeguards prevent conflicting operations and duplicate mutation submissions.
- Failed retrieval must not open an allocation dialog with invalid data.
- Superseded allocation sessions must not report obsolete retrieval errors.
- Rejected mutations preserve the editing draft where recovery permits.
- A successful mutation followed by failed refresh is recovered through retrieval, not by repeating the mutation.
- Category cards remain mounted during pending operations to preserve their UI state.
- Supplementary dataset failures do not unnecessarily disable unrelated configuration workflows.
- A mutation completing after a context change must not initiate an obsolete refresh that interferes with the current context.

## 5. Testing and verification

The lab extends the existing backend and API adapter testing patterns with frontend interaction tests using Vitest, jsdom, React Testing Library, and mocked API services.

### Ordinary monthly allocation

The interaction suite covers:

- Correct retrieval identity and schedule presentation.
- Failed retrieval, stale responses, and fresh retrieval after reopening.
- View/edit transitions and revision restrictions.
- Allocation classification and draft initialization.
- Full-precision payload construction and manual validation.
- Preservation of drafts when switching modes or recovering from rejected mutations.
- Duplicate submission prevention and post-mutation refresh recovery.

### Crop-specific monthly allocation

The interaction suite covers:

- Coverage retrieval for valid client and forecast year contexts.
- Independent and non-blocking coverage loading.
- Coverage failure without disabling crop plan configuration.
- Correct missing-allocation indicators for persisted crops.
- Exclusion of draft crops from allocation workflows.
- Stale coverage response handling.
- Allocation session closure following context changes.
- On-demand schedule retrieval and fresh retrieval after reopening.
- Financial source navigation without additional requests.
- Allocation viewing and editing across forecast revisions.
- Draft initialization and mutation scope selection.
- Individual and all-crop mutation payload construction.
- Validation of empty and zero-total allocation drafts.
- Preservation of drafts following rejected mutations.
- Confirmed-success refresh failure and unknown mutation outcome recovery.
- Duplicate submission prevention.
- Mutation completion across context changes.
- Preservation of existing crop field mutation and recovery behavior.

### Cross-context mutation regression

Interaction testing identified a defect in which a mutation initiated under one client and forecast year could complete after the user had navigated to another context.

The mutation's captured refresh function retained the original context. Invoking that function after mutation completion could initiate a new retrieval for the obsolete context and overwrite the currently loaded dataset.

Existing context-matching safeguards prevented the obsolete data from being displayed, but did not prevent valid current-context data from being displaced.

The resulting regression requirement is that mutation completion must not initiate an obsolete refresh that interferes with the currently selected context.

This requirement applies to both crop field and crop allocation mutations.

### Regression verification

Consequential regression tests should be challenged by deliberately reintroducing the corresponding defect where practical. A passing test suite is not sufficient evidence that a particular defect is detectable.

Overlapping safeguards and premature asynchronous assertions must be considered when evaluating regression tests.

Manual integration checks complement automated tests. Mocked frontend interaction tests verify application behavior at the API boundary; they do not independently establish database persistence or native browser dialog behavior.

## 6. Engineering lessons

### Valid initial state is a correctness requirement

Initializing an empty catalog as `ready` allowed dependent requests to start prematurely. Concurrent failures could overwrite shared recovery information and leave the application unable to recover correctly.

Initializing the catalog as `loading` removed the invalid startup condition.

### Context integrity depends on representation as well as identity

`Object.entries()` returns string keys, even when the original identifiers are numeric. Identifier normalization is necessary before strict context comparisons.

A misspelled state discriminator (`valie` instead of `valid`) also demonstrated how a small implementation error can disable an otherwise sound context guard.

JavaScript `Map` provides an alternative grouping mechanism when preserving numeric key types is desirable.

### Request freshness does not establish context validity

Read generation counters protect against responses arriving out of order. They do not independently establish whether a newly initiated request belongs to the current application context.

An asynchronous mutation may retain functions and values captured when the operation began. After navigation, invoking those functions can initiate a chronologically newer but contextually obsolete request.

Request sequencing and context validation therefore address different correctness requirements.

The originating context of an asynchronous operation must be considered when determining whether its subsequent UI side effects remain appropriate.

### Separate independent datasets according to their responsibilities

Crop plan records and allocation coverage were initially considered for a combined refresh lifecycle to reduce implementation complexity.

The implemented independent retrieval design demonstrated that separate effects and dataset-specific refresh functions could achieve better failure isolation without substantial additional orchestration.

The availability of supplementary information should not become an unnecessary prerequisite for the availability of primary configuration functionality.

### Separate draft state from derived values

Raw editable inputs, computed presentation values, and validated mutation payloads serve different purposes.

Keeping them separate reduces synchronization requirements and makes financial transformation logic independently testable.

### Component boundaries do not require separate dialog lifecycles

The crop allocation workflow demonstrated that viewing and editing can be represented by distinct components within a single dialog shell.

Session-level state remains available while the edit form maintains its own independent draft lifecycle.

This reduces unnecessary modal transitions and preserves clear component responsibilities.

### Function identity and captured context are distinct concerns

React callback memoization and refs provide mechanisms for controlling function identity and accessing changing values across asynchronous operations.

Stable callback identities can prevent unnecessary effect execution. However, stable identity alone does not establish that an asynchronous operation has access to the latest application context.

These mechanisms should be selected according to the behavior required rather than introduced indiscriminately.

### Delegate implementation, retain architectural ownership

AI-assisted implementation was expanded from repetitive API adapters and tests to presentation components, mutation dialogs, and the crop-specific allocation frontend.

Human engineering ownership was retained over domain contracts, component responsibilities, behavioral requirements, scope boundaries, and acceptance decisions.

The delegated implementation also introduced alternative approaches that improved upon earlier architectural decisions. These alternatives were accepted after their mechanisms and behavioral consequences were understood.

Delegation does not require restricting implementation to the technical patterns already familiar to the reviewing engineer.

### Code review is distinct from implementation

The crop allocation extension introduced a substantial human review of delegated frontend implementation.

Review concentrated on:

- Correct propagation of resource identities.
- Ownership of application and session state.
- Mutation scope and payload construction.
- Integration with existing orchestration mechanisms.
- Asynchronous execution and context safeguards.
- Error classification and recovery behavior.
- Maintainability of component responsibilities.

Unfamiliar implementation mechanisms were investigated sufficiently to evaluate their purpose and consequences.

Code review was complemented by automated interaction testing rather than treated as a substitute for behavioral verification.

### Design interaction tests before implementation

The development process was refined to define behavioral contracts and corresponding interaction test cases before frontend implementation, delegate test implementation after the feature is built, and verify consequential regression tests against deliberate defects where practical.

The cross-context mutation defect demonstrated the value of this process: a behavioral requirement established before implementation exposed a timing-dependent defect that had not been identified through code review or ordinary manual walkthroughs.

## 7. Scope boundaries and subsequent work

This lab implements ordinary QBO-related financial configuration and crop-specific monthly allocation workflows.

The following remain outside its scope:

- Automated QBO data ingestion.
- Forecast engine execution and financial calculation integration.
- Downstream financial presentation.
- Forecast execution readiness enforcement based on allocation coverage.
- Allocation deletion workflows.
- Shared crop allocation defaults and inheritance mechanisms.
- Cross-crop schedule comparison and mixed-state editing.
- Additional allocation imbalance warnings beyond the implemented editing feedback.
- User-configurable financial source catalogs.

### Deferred architectural debt

Financial source definitions remain developer-managed reference data.

Crop-specific financial outputs do not correspond one-to-one with crop plan input categories because multiple inputs may contribute to a single financial output, and individual inputs may contribute to multiple outputs.

The current implementation therefore uses explicit financial source mappings rather than introducing a direct foreign key relationship between crop plan categories and financial sources.

The frontend's crop allocation source definitions and the forecasting engine's financial source mappings must remain consistent with the seeded reference data.

This dependency should be revisited before exposing financial source management to users or when maintaining the mappings becomes a meaningful operational burden.

### Subsequent configuration system

Debt Schedule Configuration remains the final configuration system to be implemented before progressing to forecast engine integration.

The architectural and reliability patterns established throughout the Client Management, Crop Plan, and QBO Configuration experiments provide the foundation for that implementation.

## 8. Outcome

Lab 09 establishes structured annual and monthly financial inputs for the forecasting engine, covering both ordinary financial sources and crop-specific financial allocations.

The experiment extends the reusable frontend architecture for context-aware retrieval, revision resolution, independent dataset lifecycles, mutation orchestration, and recovery.

It also establishes a more scalable engineering workflow combining human architectural ownership, AI-assisted implementation, human code review, and automated behavioral verification.

The completion of this lab leaves Debt Schedule Configuration as the remaining financial configuration domain before forecast engine integration.