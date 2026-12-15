# Project Status

## Milestone 1 — Project foundation

### Completed
- Added React/Vite, Express, and FastAPI service shells.
- Added Docker Compose services for frontend, backend, AI engine, worker foundation, PostgreSQL, and Redis.
- Added PostgreSQL/Redis persistence and service health checks.
- Added backend readiness checks for PostgreSQL, Redis, and FastAPI.
- Added a frontend-to-backend health check through the Vite proxy.

### Files created
- Root: `.gitignore`, `.env.example`, `docker-compose.yml`, `README.md`, `PROJECT_STATUS.md`.
- Frontend: Vite package/config, initial React page and styles, Dockerfile.
- Backend: Express server, dependency checks, worker foundation, package manifest, Dockerfile.
- AI engine: FastAPI health app, package metadata, Dockerfile.

### Verification
- `docker compose config --quiet` passed.
- Frontend `npm run build` passed.
- Backend JavaScript syntax checks passed.
- Backend health/readiness test passed with stubbed PostgreSQL and Redis clients and a live local mock AI HTTP service.
- Python `py_compile` passed.
- Full Compose build/start remains unverified: Docker CLI is installed, but the Docker Desktop Linux engine pipe is unavailable in this environment.

### Known limitations
- The worker is a service shell and does not process jobs; BullMQ is Milestone 6.
- The local `.env.example` credentials are placeholders for local development only.

### Milestone 1 gate
- Full Compose acceptance remains unverified because the Docker engine was unavailable. The user requested moving ahead to Milestone 2.

## Milestone 2 — Database and authentication

### Implemented
- Added Prisma `User` and `RefreshToken` models and an initial PostgreSQL migration.
- Added registration, login, refresh-token rotation, logout, and authenticated current-user endpoint.
- Passwords use bcrypt hashes. Refresh tokens are random opaque values with only SHA-256 hashes stored in PostgreSQL; access tokens are 15-minute JWTs.
- Added Zod request validation, consistent error envelopes, and authentication middleware.
- Added a controlled one-shot Compose migration service.
- Added API and database design documentation under `docs/`.

### Verification
- Prisma Client generation passed.
- Prisma schema-to-SQL migration diff generated and committed to the migration folder.
- `npx prisma validate` passed.
- Auth API tests passed against an in-memory Prisma test double: registration, invalid/duplicate registration, login/bad credentials, protected profile, refresh rotation/reuse rejection, and logout.
- Health/readiness test passed.
- `npm audit` reported zero vulnerabilities after dependency version adjustments.
- `docker compose config --quiet` passed.
- PostgreSQL is reachable at `127.0.0.1:5432`; `npx prisma migrate status` and the migration command confirmed the auth schema was present before Milestone 3.
- Auth API tests use an in-memory Prisma test double; real login/register against PostgreSQL has not been exercised.

### Known limitations
- Logout revokes the refresh token; already-issued access JWTs remain usable until their 15-minute expiry.
- The `/users/me` endpoint demonstrates authentication. Per-resource ownership checks will be added with workflow resources.
- Auth0 was discussed as a possible direction, but the current implementation still uses the local JWT/password flow.

## Milestone 3 — Visual workflow editor (implementation complete; live UI check pending)

### Implemented
- Added React Flow canvas, draggable node palette, custom nodes, connecting, selection, labels, JSON configuration editing, and node deletion.
- Added login/register screen and session refresh using the current backend auth API.
- Added workflow CRUD routes with per-user scoping, graph validation for duplicate IDs and missing edge endpoints, and immutable graph versions.
- Added `Workflow` and `WorkflowVersion` Prisma models plus a migration.
- Added API/database docs and editor setup notes.

### Verification
- PostgreSQL migration `20261121000000_add_workflows` applied successfully to the configured local database.
- `npx prisma validate` passed.
- Backend suite passed: 3 tests, including graph persistence/versioning and cross-user denial using a Prisma test double.
- Frontend production build passed.
- Compose configuration validation passed.
- A request to the already-running `localhost:3000` service returned 404 for `/api/v1/workflows`, so that process needs restarting to load the new route. Browser save/reload against the current process remains unverified.

### Acceptance follow-up
- The already-running backend returned 404 for the new workflow API before Milestone 4 work, so restart it before the end-to-end editor check.

## Milestone 4 — Graph engine (implementation complete; integration check pending)

### Implemented
- Added a graph parser that builds node lookup, forward/reverse adjacency lists, and dependency maps.
- Added a node registry with supported types, handles, categories, and Zod configuration schemas.
- Added graph validation for shape, IDs, node types/configuration, trigger presence, handles, self-edges, missing endpoints, size limits, and cycles.
- Added deterministic Kahn topological sorting and a per-run execution context.
- Added authenticated `POST /api/v1/workflows/:id/validate` returning validation errors and topological order.
- Added graph-engine documentation and focused unit/API tests.

### Verification
- Backend suite passed: 9 tests covering graph indexes, topological sorting, cycles, node validation, context, scheduling, conditional branches, and authenticated workflow routes.
- `npx prisma validate`, frontend production build, and `docker compose config --quiet` passed.
- Database has the M3 workflow tables applied.
- The already-running backend returned 404 for workflow routes before this milestone, so a live endpoint check still requires restarting that process.

### Known limits
- This milestone validates and orders graphs but does not execute nodes or schedule parallel tasks; those are Milestone 5.
- The editor can save draft node configurations; explicit validation reports incomplete AI/condition/HTTP configs.

### Next milestone
- Milestone 5 was started at the user's request; the live validation endpoint check still needs a backend restart.

## Milestone 5 — Workflow execution (implementation complete; live DB execution pending)

### Implemented
- Added a bounded-concurrency scheduler that waits for dependencies, skips unselected conditional branches, and stops scheduling after node failures.
- Added real local executors for manual trigger, condition, and output nodes. AI and HTTP nodes return explicit not-yet-integrated failures.
- Added synchronous authenticated `POST /api/v1/workflows/:id/execute` using the latest immutable version.
- Added persisted workflow execution, node execution, and log models/migration; node state transitions and outputs are written through Prisma callbacks.
- Added branch-specific condition handles in the canvas and execution documentation.

### Verification
- Backend suite passed: 9 tests, including bounded parallel work and selected conditional path behavior.
- Frontend production build, Prisma schema validation, and Compose configuration validation passed.
- Migration `20261123000000_add_execution_records` applied successfully to the configured local PostgreSQL database.
- The original synchronous endpoint was not exercised against the live backend. Prisma Client regeneration has since succeeded during Milestone 6 work.

### Limits and next step
- The initial implementation ran synchronously; Milestone 6 moved execution into BullMQ.
- AI nodes wait for Milestone 7 and HTTP integrations for Milestone 8.
- Restart the backend and worker before doing a live execution check.

## Milestone 6 — Background execution and run history

### Implemented
- Added BullMQ queueing. `POST /api/v1/workflows/:id/execute` now creates a `PENDING` execution, queues it, and returns `202 Accepted`.
- Added a separate worker with configurable job and node concurrency, three attempts with exponential backoff, and periodic recovery of pending database records.
- Added idempotency keys scoped to each user and execution ID job deduplication.
- Added retry resumption from completed nodes, persisted retry counts, and cancellation for queued or running executions.
- Added authenticated, owner-scoped execution history, execution detail, log, and cancellation routes.
- Added execution input, idempotency key, cancellation timestamp, and `CANCELLED` status to the Prisma schema and database migration.
- Updated Compose to pass Redis and worker concurrency settings to the worker, and updated API/database/engine documentation.

### Verification
- Backend suite passed: 13 tests, including queue job identity, enqueue/idempotency behavior, ownership checks, cancellation, retry resumption, and cancellation boundaries.
- Prisma schema validation and Client generation passed.
- Migration `20261125000000_add_execution_queue_controls` deployed successfully to the configured PostgreSQL database.
- Worker JavaScript syntax checks, Redis queue healthcheck, and `docker compose config --quiet` passed.
- A live API + BullMQ worker smoke test passed against the configured PostgreSQL and Redis services. It verified `202 Accepted`, persisted node completion/logs, and idempotent request replay; test records and queue job were cleaned up.
- Full Compose image build/start was not run.

### Limits and next step
- At this milestone's completion, local executors were manual trigger, condition, and output; AI support was Milestone 7 and HTTP integrations were Milestone 8.
- Queue retries provide at-least-once processing. Any future external side-effect node must use a stable idempotency key to avoid duplicate effects.
- Restart the user's persistent API and worker processes to load these changes before using the new routes from Postman.

## Milestone 7 — AI engine (implementation complete; live provider check pending)

### Implemented
- Added a FastAPI AI service with internal-key-protected generation, classification, summarization, and structured extraction endpoints.
- Added an OpenRouter client with configurable model selection, request timeouts, bounded retries, safe provider error handling, JSON-schema response mode, and local output validation.
- Added versioned task prompts and per-node model/prompt configuration.
- Added `ai.classify`, `ai.summarize`, and `ai.extract` beside `ai.generate`; the JavaScript worker sends each node's upstream input to FastAPI and uses the validated result as the downstream node output.
- Added AI usage persistence per execution, node, and retry attempt, including model, prompt version, input/output tokens, provider-reported cost when returned, and latency.
- Updated the editor to accept manual-trigger JSON, poll queued execution details, and display node outputs after the worker completes.
- Added [AI engine setup and request examples](docs/ai-engine.md), API documentation, and the usage-record migration.

### Verification
- AI-engine suite passed: 12 pytest cases covering auth, request validation, model selection, generation, classification, provider errors/retries, and structured output validation.
- Backend suite passed: 15 Node tests, including the worker-to-AI-engine request and persisted usage callback.
- Frontend production build passed.
- Prisma schema validation passed; the AI usage migration was deployed to the configured PostgreSQL database; Prisma Client generation passed.
- `docker compose config --quiet` passed.

### Live provider check
- No OpenRouter key is configured in the project environment, so no paid/live model request was made. Set `OPENROUTER_API_KEY`, `OPENROUTER_DEFAULT_MODEL`, and the shared `AI_ENGINE_API_KEY` in `.env` before trying an AI node through the editor.
- A real OpenRouter call is still needed to verify account credentials, model availability, provider-specific structured-output support, and real usage values.

### Next milestone
- Milestone 8 adds a real HTTP integration node.
