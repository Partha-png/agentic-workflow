
<<<<<<< HEAD
A visual platform for building, validating, and running AI-powered workflows. Users connect nodes in a React editor; a JavaScript workflow engine validates and schedules the graph; background workers execute it and send AI tasks to a separate Python service.

The core platform through **Milestone 10** is implemented: HTTP integrations and signed webhook triggers, request tracing, structured logs, rate limits, usage summaries, execution guardrails, and Langfuse AI tracing. Gmail OAuth/actions, broader evaluation and load/security verification, and cloud deployment remain. See [Project Status](PROJECT_STATUS.md) and the [API specification](docs/api-spec.md) for details.

## Highlights

- Visual workflow editor built with React Flow: add nodes, connect them, configure them, save workflows, and run them.
- Graph validation for node configuration, missing endpoints, invalid handles, duplicate IDs, unreachable nodes, and cycles.
- Immutable workflow versions, so a run records exactly which graph version it used.
- Asynchronous execution using BullMQ and Redis, with retries, idempotency, cancellation, and execution history.
- A custom JavaScript scheduler that supports dependencies, bounded concurrency, and conditional branches.
- HTTP request and signed webhook trigger nodes, with SSRF protections, bounded requests, and encrypted per-user header credentials.
- Separate FastAPI AI service using Hugging Face Inference Providers, configurable models, versioned prompts, structured output validation, and token/latency tracking.
- Langfuse traces for each AI node call, including execution correlation, model, latency, token usage, reported cost, and failures.
- Correlated request/worker/AI logs, Redis-backed API rate limits, and authenticated AI usage summaries.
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
    AI -->|HTTPS| HF[Hugging Face Inference Providers]
    Worker --> DB
```

PostgreSQL is the source of truth for users, workflows, immutable graph versions, executions, node results, logs, and AI usage. Redis and BullMQ handle background job delivery; they do not replace the database execution history.

### A workflow run, step by step

1. A user saves a workflow; each graph save creates a new immutable version.
2. The API validates the graph, creates a pending execution in PostgreSQL, queues it, and returns `202 Accepted`.
3. The worker loads that exact saved graph version and schedules nodes when their dependencies are ready.
4. For an AI node, the worker retrieves the user's encrypted Hugging Face token and sends it to FastAPI over the internal service network. FastAPI calls Hugging Face and validates the result.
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
| Webhook trigger | Starts a run from a signed inbound HTTP request | `{}` |
| HTTP request | Calls a public HTTP(S) API and returns status/body data | `{"url":"https://api.example.com/items","method":"GET"}` |
| Output | Records a final message in the execution log | `{"message":"Workflow finished"}` |

AI nodes accept an optional `model`. Model selection uses the node override first, then a task-specific setting, then `HF_DEFAULT_MODEL`. Users save their own Hugging Face token in the editor's AI provider settings; it is encrypted in PostgreSQL and is never stored in a workflow. See [AI Engine setup and examples](docs/ai-engine.md).

For HTTP requests, add an optional `credentialId` to the node configuration to use encrypted authorization headers. Create credentials with `POST /api/v1/integrations/credentials`; see [the API specification](docs/api-spec.md). A webhook URL is available from `GET /api/v1/workflows/:id/webhooks` after configuring `WEBHOOK_SIGNING_SECRET` and saving a Webhook trigger node. The route returns the secret-bearing URL, so treat it like a password.

## Technology stack

| Area | Technology |
|---|---|
| Frontend | React, Vite, React Flow |
| API | Node.js, Express, Zod |
| Workflow engine and worker | JavaScript, BullMQ |
| AI service | Python, FastAPI, Pydantic, HTTPX, JSON Schema |
| Model provider | Hugging Face Inference Providers |
| Data | PostgreSQL, Prisma |
| Queue and job delivery | Redis |
| Local services | Docker Compose |

## Run locally with Docker Compose

### Prerequisites

- Docker Desktop with the Linux container engine enabled.
- A Hugging Face account and an access token with Inference Providers permission to run AI nodes. Each user saves their own token in the editor.

### 1. Configure environment variables

From the repository root, copy the example environment file:

```powershell
Copy-Item .env.example .env
```

Set these values in `.env`:

```dotenv
AI_ENGINE_API_KEY=<long-random-secret>
HF_ROUTER_BASE_URL=https://router.huggingface.co/v1
HF_DEFAULT_MODEL=deepseek-ai/DeepSeek-R1:fastest
JWT_ACCESS_SECRET=<unique-secret-at-least-32-characters>
WEBHOOK_SIGNING_SECRET=<unique-random-secret-at-least-32-characters>
WEBHOOK_BASE_URL=http://localhost:3000
INTEGRATION_ENCRYPTION_KEY=<base64-encoded-random-32-byte-key>
LANGFUSE_PUBLIC_KEY=<your-langfuse-project-public-key>
LANGFUSE_SECRET_KEY=<your-langfuse-project-secret-key>
LANGFUSE_BASE_URL=https://cloud.langfuse.com
LANGFUSE_TRACING_ENVIRONMENT=development
LANGFUSE_CAPTURE_CONTENT=false
```

`AI_ENGINE_API_KEY` is the internal shared secret between the worker and FastAPI service. Users enter their own Hugging Face token in the editor; the backend encrypts it using `INTEGRATION_ENCRYPTION_KEY` and does not return it after saving. Optional task-specific model settings are documented in [docs/ai-engine.md](docs/ai-engine.md). Do not commit `.env` or use local example credentials in a deployed environment.

`INTEGRATION_ENCRYPTION_KEY` encrypts saved HTTP credentials and Hugging Face tokens at rest. Keep it stable: changing it makes existing credentials unreadable. Set `WEBHOOK_BASE_URL` to the public API origin when deploying outside localhost.

`DATABASE_URL`, `REDIS_URL`, and `AI_ENGINE_URL` are for services run directly on your machine. Compose uses `COMPOSE_DATABASE_URL`, `COMPOSE_REDIS_URL`, and its internal service URLs so host `localhost` settings are not sent into containers.

Langfuse tracing activates when both Langfuse project keys are configured. It records task/model, prompt version, workflow execution, node, request ID, latency, token counts, reported cost, and failures. Prompt, input, and generated output content are omitted by default; set `LANGFUSE_CAPTURE_CONTENT=true` only when you're comfortable sending that workflow data to your Langfuse project. Langfuse Cloud works with the default base URL; for self-hosting, use a server version compatible with the SDK major.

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
- The internal AI service checks `X-AI-Engine-Key`; each user's Hugging Face token is decrypted by the worker only when an AI node executes.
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

The automated tests use mocked provider responses and do not make paid Hugging Face requests. A live provider call requires a user's valid token and a model available through Inference Providers. See [PROJECT_STATUS.md](PROJECT_STATUS.md) for the latest verification record.

## Documentation

- [Project status and milestone progress](PROJECT_STATUS.md)
- [API specification](docs/api-spec.md)
- [AI engine setup, configuration, and node examples](docs/ai-engine.md)
- [Workflow graph engine and execution](docs/workflow-engine.md)
- [Database schema and migrations](docs/database-schema.md)

## Roadmap

- **Milestone 8 — Integrations:** HTTP Request and signed webhook trigger nodes are implemented. Gmail OAuth/actions remain.
- **Milestone 9 — Observability and hardening:** request IDs, structured logs, Redis-backed rate limits, usage summaries, HTTP egress/size/time limits, encrypted credentials, and AI/concurrency caps are implemented. Broader evaluations and load/security verification remain.
- **Milestone 10 — AI observability:** Langfuse traces group AI calls by workflow execution and expose model, token, cost, latency, and failure data. Capturing prompt/input/output content is opt-in.
- **Milestone 11 — Production deployment:** build and publish images, configure AWS services and secrets, and deploy the API, worker, AI engine, database, and queue.

Production deployment is not complete yet. The project status file tracks what has been tested locally and what still needs live or cloud verification.
=======
>>>>>>> 71c25f383600e351d1900e72966889778961a6a3
