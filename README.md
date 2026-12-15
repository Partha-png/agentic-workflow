# AI Workflow Automation Platform

A visual platform for building, validating, and running AI-powered workflows. Users connect nodes in a React editor; a JavaScript workflow engine validates and schedules the graph; background workers execute it and send AI tasks to a separate Python service.

The core platform through **Milestone 7** is implemented. The planned HTTP/Gmail integrations, production hardening and observability, and cloud deployment are still ahead. See [Project Status](PROJECT_STATUS.md) and the [API specification](docs/api-spec.md) for details.

## Highlights

- Visual workflow editor built with React Flow: add nodes, connect them, configure them, save workflows, and run them.
- Graph validation for node configuration, missing endpoints, invalid handles, duplicate IDs, unreachable nodes, and cycles.
- Immutable workflow versions, so a run records exactly which graph version it used.
- Asynchronous execution using BullMQ and Redis, with retries, idempotency, cancellation, and execution history.
- A custom JavaScript scheduler that supports dependencies, bounded concurrency, and conditional branches.
- Separate FastAPI AI service with OpenRouter model selection, versioned prompts, structured output validation, and token/latency tracking.
- User authentication, owner-scoped workflow and execution APIs, and persisted execution logs and AI usage.

## Architecture

```mermaid
flowchart LR
    Browser[React workflow editor] -->|REST / JSON| API[Express API]
    API --> DB[(PostgreSQL / Prisma)]
    API --> Queue[(Redis / BullMQ)]
    Queue --> Worker[JavaScript workflow worker]
    Worker --> Engine[Custom graph engine]
    Worker -->|Internal key protected request| AI[FastAPI AI engine]
    AI -->|HTTPS| OpenRouter[OpenRouter]
    Worker --> DB
```

PostgreSQL is the source of truth for users, workflows, immutable graph versions, executions, node results, logs, and AI usage. Redis and BullMQ handle background job delivery; they do not replace the database execution history.

### A workflow run, step by step

1. A user saves a workflow; each graph save creates a new immutable version.
2. The API validates the graph, creates a pending execution in PostgreSQL, queues it, and returns `202 Accepted`.
3. The worker loads that exact saved graph version and schedules nodes when their dependencies are ready.
4. For an AI node, the worker sends its input to FastAPI over the internal service network. FastAPI calls OpenRouter and validates the result.
5. The worker saves node status, output, logs, and AI usage. The editor polls the execution endpoint and displays the run status and node outputs.

The JavaScript engine controls the user's workflow graph. The Python AI service handles prompt assembly and model-provider requests.

## Current node library

| Node | What it does | Configuration example |
|---|---|---|
| Manual trigger | Starts a run with JSON input | `{}` |
| AI generate | Generates text from its input | `{"prompt":"Write a short reply"}` |
| AI classify | Selects one of the given categories | `{"categories":["support","sales","other"]}` |
| AI summarize | Summarizes its input | `{"prompt":"Summarize in one sentence"}` |
| AI extract | Returns data matching a JSON Schema | `{"outputSchema":{"type":"object","properties":{"orderId":{"type":"integer"}},"required":["orderId"],"additionalProperties":false}}` |
| Condition | Chooses a true or false branch | `{"field":"category","operator":"equals","value":"support"}` |
| Output | Records a final message in the execution log | `{"message":"Workflow finished"}` |

AI nodes accept an optional `model`. Model selection uses the node override first, then a task-specific model setting, then `OPENROUTER_DEFAULT_MODEL`. See [AI Engine setup and examples](docs/ai-engine.md) for node inputs, model settings, and structured-output details.

The HTTP Request node is visible in the editor but its executor is not implemented yet. HTTP, Gmail, and webhook integrations are planned work.

## Technology stack

| Area | Technology |
|---|---|
| Frontend | React, Vite, React Flow |
| API | Node.js, Express, Zod |
| Workflow engine and worker | JavaScript, BullMQ |
| AI service | Python, FastAPI, Pydantic, HTTPX, JSON Schema |
| Model provider | OpenRouter |
| Data | PostgreSQL, Prisma |
| Queue and job delivery | Redis |
| Local services | Docker Compose |

## Run locally with Docker Compose

### Prerequisites

- Docker Desktop with the Linux container engine enabled.
- An OpenRouter API key and a model ID to run AI nodes. The rest of the platform can start without them, but AI inference will not work.

### 1. Configure environment variables

From the repository root, copy the example environment file:

```powershell
Copy-Item .env.example .env
```

Set these values in `.env`:

```dotenv
AI_ENGINE_API_KEY=<long-random-secret>
OPENROUTER_API_KEY=<your-openrouter-key>
OPENROUTER_DEFAULT_MODEL=<provider/model-id>
JWT_ACCESS_SECRET=<unique-secret-at-least-32-characters>
```

`AI_ENGINE_API_KEY` is one shared secret used between the worker and FastAPI service. `OPENROUTER_API_KEY` stays on the server side; it is never sent to the browser. Optional task-specific model variables are documented in [docs/ai-engine.md](docs/ai-engine.md). Do not commit `.env` or use the local example credentials in a deployed environment.

### 2. Start the services

Run from the repository root:

```powershell
docker compose up --build
```

Compose starts the frontend, Express API, workflow worker, FastAPI AI service, PostgreSQL, and Redis. A one-shot migration service runs Prisma's `migrate deploy` before the API starts.

### 3. Open the app

- Frontend: <http://localhost:5173>
- API liveness: <http://localhost:3000/health>
- API readiness: <http://localhost:3000/ready>

The AI service is internal to the Compose network and does not publish port 8000 to the host. Use `docker compose ps` and `docker compose logs ai-engine` to inspect the service. The backend readiness endpoint checks the AI service health.

### 4. Create and run a workflow

1. Register an account and sign in.
2. Create a workflow and connect a Manual trigger to an AI node.
3. Select the AI node and enter its configuration as JSON. For example, AI summarize: `{"prompt":"Summarize in one sentence"}`.
4. Expand **Manual trigger input (JSON)** and enter data such as `{"message":"My shipment is delayed"}`.
5. Save the workflow, click **Run**, then open **View node outputs** when execution completes.

For a classification example and the corresponding internal API contract, see [docs/ai-engine.md](docs/ai-engine.md). All service endpoints are listed in [docs/api-spec.md](docs/api-spec.md).

To stop the services, run `docker compose down`. PostgreSQL and Redis data are stored in named Docker volumes and remain available when services are stopped.

## Authentication and security notes

- Passwords are stored as bcrypt hashes.
- Access tokens are short-lived JWTs; refresh tokens are sent as HttpOnly cookies and stored in PostgreSQL as hashes.
- Workflow and execution queries are scoped to the authenticated user's ID.
- The internal AI service checks `X-AI-Engine-Key`; the OpenRouter key remains in server-side environment configuration.
- Example `.env` values are for local development only. Use HTTPS and managed secrets for a real deployment.

## Run tests and checks

### Backend

```powershell
cd backend
npm ci
npm test
$env:DATABASE_URL = "postgresql://workflow:local-development-only@localhost:5432/workflow_platform"
npx prisma validate
```

### AI engine

```powershell
cd ai-engine
python -m pip install -e ".[dev]"
python -m pytest
```

### Frontend

```powershell
cd frontend
npm ci
npm run build
```

The automated tests use mocked provider responses and do not make paid OpenRouter requests. A live provider test requires valid credentials and a supported model. See [PROJECT_STATUS.md](PROJECT_STATUS.md) for the latest verification record.

## Documentation

- [Project status and milestone progress](PROJECT_STATUS.md)
- [API specification](docs/api-spec.md)
- [AI engine setup, configuration, and node examples](docs/ai-engine.md)
- [Workflow graph engine and execution](docs/workflow-engine.md)
- [Database schema and migrations](docs/database-schema.md)

## Roadmap

- **Milestone 8 — Integrations:** implement the HTTP Request node, Gmail OAuth/actions, and webhook triggers.
- **Milestone 9 — Observability and hardening:** add tracing, structured logs, rate limits, cost/concurrency controls, evaluations, and load/security tests.
- **Milestone 10 — Production deployment:** build and publish images, configure AWS services and secrets, and deploy the API, worker, AI engine, database, and queue.

Production deployment is not complete yet. The project status file tracks what has been tested locally and what still needs live or cloud verification.
