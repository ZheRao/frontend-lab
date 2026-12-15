# Frontend Experiments

A collection of small, focused frontend projects for learning JavaScript, React, and practical software engineering through hands-on experimentation.

Each experiment explores a bounded set of behaviors and mechanisms before applying the lessons to larger projects.

## Index

| Experiment | Summary |
| --- | --- |
| [01 — Task Tracker](./01-task-tracker/) | Explore React state, component communication, asynchronous CRUD, error recovery, and UI lifecycle behavior through a small task-management app. |
| [02 — UI State Lab](./02-ui-state-lab/) | Model and manually verify Client CRUD Add/Edit/Delete workflows, isolated drafts, validation/error overlays, pending guards, and simulated request outcomes in React (no backend).|
| [03 — Async Request Lab](./03-async-request-lab/) | Asynchronous Client CRUD with authoritative loading/refresh, duplicate-request guards, retryable and blocking errors, five-second long-wait recovery, stale-result isolation, and non-disruptive late-success notices. |
| [04 — http-contract-lab](./04-http-contract-lab/) | Established and manually verified React–FastAPI CRUD communication, explicit HTTP outcome contracts, standardized API errors, and context-aware recovery policies using a simulated in-memory backend. |
| [05 — Database Integrity Lab](./05-database-integrity-lab/) | Replaced simulated Client CRUD storage with SQLite-backed transactions, database integrity constraints, classified errors, and verified FastAPI integration (58 documented automated cases). |
| [06 — React Router Lab](./06-react-router-lab/) | Restructured standalone Client Management into a reusable multi-page application with a persistent collapsible sidebar, declarative URL routing, shared navigation metadata, and verfieid preservation of existing CRUD functionality across navigation. |
| [07 — Crop Plan Frontend Lab](./07-cp-static-ui-lab/) | Built a URL-driven, single-page crop input configuration prototype with tested revision inheritance/history, reusable crop cards, ephemeral drafts, and simulated asynchronous append → refresh → render workflows; backend authority and full error verification move to Lab 08. |
| [08 — Crop Plan Full-Stack Integration](./08-cp-full-stack-lab/) | Replaced the Lab 07 in-memory Crop Plan service with tested SQLite/FastAPI append-only persistence and server-backed catalogs, preserving revision inheritance, async recovery, and Client Management regression behavior (146 Vitest + 119 pytest tests reported passing; closed 2026-11-20) |
| [Lab 09 — QBO Configuration and Crop-Specific Monthly Allocation](./09-qbo-config-lab/) | Implements revision-aware financial projections, prior-year actuals, ordinary and crop-specific monthly allocation schedules, independent dataset retrieval, context-safe mutation orchestration, and automated behavioral verification while extending the engineering workflow to include delegated implementation and human code review. |