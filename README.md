# Frontend Experiments — Configuration Systems

A progressive engineering project that began with focused JavaScript and React experiments and culminated in a full-stack financial forecast configuration application.

**Configuration development phase: complete (2026-12-23).** 

## Completed capabilities

| System | Capability |
| --- | --- |
| Client Management | Client CRUD and fiscal year end configuration |
| Crop Plan | Append-only crop inputs and revision inheritance |
| QBO Input Configuration | Prior-year actuals, derived projections and fixed overrides |
| Monthly Allocation | Ordinary and crop-specific monthly allocation schedules |
| Debt Schedule | Loan CRUD, monthly payments and transactional consolidation into existing forecast inputs |

## Architecture

The application uses React and React Router for its frontend, FastAPI and Pydantic for HTTP contracts, and SQLite for local persistence. Vitest and pytest provide automated verification.

Configuration is scoped by client and forecast year, with revision-aware behavior where applicable. The backend owns persistence and transactional integrity; the frontend manages interaction, validation, request lifecycle and recovery. Debt schedules consolidate into established annual configuration and monthly allocation contracts.

The completed configuration application is the foundation for the next phase: scoped forecast execution and direct persistence of forecast outputs for read-only presentation. This README does not claim that the integrated forecast engine or production deployment is already complete.

## Run locally with a test database

### Prerequisites

Install and verify the following before running the application:

| Tool | Requirement | Verification |
| --- | --- | --- |
| Git | Working installation for cloning the repository | `git --version` |
| Node.js | A supported modern release compatible with the frontend dependencies; Node.js 24 LTS is a recommended starting point | `node --version` |
| npm | Working installation, normally bundled with Node.js | `npm --version` |
| Python | 3.13 or newer, as declared in `backend/pyproject.toml` | `python --version` |
| Poetry | Poetry 2.x, with access to the compatible Python interpreter | `poetry --version` |

The frontend uses React 19, React Router 8, Vite 8 and Vitest 5. The backend uses FastAPI and Uvicorn, with pytest and HTTPX2 among its development dependencies. Install these project dependencies using npm and Poetry rather than individually.

SQLite is available through Python's standard library; a separate database server is not required. A disposable test database with the required schema and reference catalogs is also needed.

The frontend manifest does not declare a Node.js `engines` requirement; the recommended Node version above is not a verified minimum.

### 1. Install backend dependencies

From the repository root, enter the final lab's backend directory:

```sh
cd 10-debt-schedule-lab/backend
poetry install
```

### 2. Prepare the test database

From `10-debt-schedule-lab/backend`, initialize a disposable local demonstration database:

```sh
poetry run python init_db.py
```

**Warning:** This command deletes the database configured by `DB_PATH` in `app/config.py`, including its `-wal` and `-shm` files. Stop the backend before running it, verify that the configured path points to a disposable database, and back up any data you want to retain. Run this command only for initial setup or an intentional reset, not on every startup.

The script applies `app/db/schema.sql`, enables SQLite WAL mode, and seeds a sample client named `Farm A` with a 2026 crop-plan record of 2,000 acres (crop ID 1, revision 1). It prints the configured database path. Ensure the parent directory of that path exists and is writable.

### 3. Start the backend

From the backend directory:

```sh
poetry run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Ensure the frontend API configuration matches the backend address.

### 4. Install and start the frontend

In a second terminal, from the repository root:

```sh
cd 10-debt-schedule-lab
npm install
npm run dev
```

Open the local URL printed by the development server (typically `http://localhost:5173` for Vite). Ensure the frontend API base URL and backend CORS configuration agree with the running services.

### 5. Explore the configuration application

Select a test client and forecast year, then navigate between the configuration pages. Where applicable, select a forecast revision. Verify that changes persist after refreshing the page. Debt Schedule is non-revisioned and requires only client/year context.

### Run automated tests

From the backend directory:

```sh
poetry run pytest
```

From the `10-debt-schedule-lab` directory:

```sh
npm run test -- --run
```

The backend fixtures in `tests/conftest.py` create isolated temporary SQLite databases using the real schema and override `app.config.DB_PATH` for API tests. No manual initialization of the demonstration database is required for these tests.

## Engineering approach

Each experiment establishes a bounded set of behavioral contracts, implements the relevant mechanisms and verifies them before progressing. The workflow evolved from manual experiments into full-stack persistence, explicit HTTP outcome contracts, automated regression tests and delegated implementation with human review.

The objective is reliable, usable configuration behavior rather than exhaustive hardening of every hypothetical edge case before integration.

## Experiment index

| Experiment | Summary |
| --- | --- |
| [01 — Task Tracker](./01-task-tracker/) | Explore React state, component communication, asynchronous CRUD, error recovery, and UI lifecycle behavior through a small task-management app. |
| [02 — UI State Lab](./02-ui-state-lab/) | Model and manually verify Client CRUD Add/Edit/Delete workflows, isolated drafts, validation/error overlays, pending guards, and simulated request outcomes in React (no backend).|
| [03 — Async Request Lab](./03-async-request-lab/) | Asynchronous Client CRUD with authoritative loading/refresh, duplicate-request guards, retryable and blocking errors, five-second long-wait recovery, stale-result isolation, and non-disruptive late-success notices. |
| [04 — http-contract-lab](./04-http-contract-lab/) | Established and manually verified React–FastAPI CRUD communication, explicit HTTP outcome contracts, standardized API errors, and context-aware recovery policies using a simulated in-memory backend. |
| [05 — Database Integrity Lab](./05-database-integrity-lab/) | Replaced simulated Client CRUD storage with SQLite-backed transactions, database integrity constraints, classified errors, and verified FastAPI integration (58 documented automated cases). |
| [06 — React Router Lab](./06-react-router-lab/) | Restructured standalone Client Management into a reusable multi-page application with a persistent collapsible sidebar, declarative URL routing, shared navigation metadata, and verified preservation of existing CRUD functionality across navigation. |
| [07 — Crop Plan Frontend Lab](./07-cp-static-ui-lab/) | Built a URL-driven, single-page crop input configuration prototype with tested revision inheritance/history, reusable crop cards, ephemeral drafts, and simulated asynchronous append → refresh → render workflows; backend authority and full error verification move to Lab 08. |
| [08 — Crop Plan Full-Stack Integration](./08-cp-full-stack-lab/) | Replaced the Lab 07 in-memory Crop Plan service with tested SQLite/FastAPI append-only persistence and server-backed catalogs, preserving revision inheritance, async recovery, and Client Management regression behavior (146 Vitest + 119 pytest tests reported passing; closed 2026-11-20) |
| [Lab 09 — QBO Configuration and Crop-Specific Monthly Allocation](./09-qbo-config-lab/) | Implements revision-aware financial projections, prior-year actuals, ordinary and crop-specific monthly allocation schedules, independent dataset retrieval, context-safe mutation orchestration, and automated behavioral verification while extending the engineering workflow to include delegated implementation and human code review. |
| [Lab 10 — Debt Schedule Configuration](./10-debt-schedule-lab/) | Implements non-revisioned loan schedules, transactional consolidation into forecast configuration and monthly allocations, fiscal-period presentation and verified CRUD interactions (37 frontend interaction tests passing; closed 2026-12-23). |