# Architecture and Request Flow

The platform separates the browser editor, public API, queue worker, and AI service. PostgreSQL holds durable application state; Redis carries background jobs and rate-limit counters.

## Services

| Component | Main responsibility |
|---|---|
| React/Vite frontend | Workflow design, configuration, authentication UI, execution requests, and result display |
| Express backend | Authentication, authorization, workflow/version APIs, validation, integration management, and queue submission |
| PostgreSQL | Accounts, workflows, immutable versions, executions, node records, logs, usage, and encrypted credentials |
| Redis | BullMQ queue and distributed rate-limit counters |
| Workflow worker | Load saved graph versions, schedule nodes, call integrations, and persist results |
| FastAPI AI engine | Prompt assembly, model-provider requests, output validation, and optional AI tracing |
| Hugging Face Inference Providers | External model inference, using each user's saved provider token |
| Langfuse | Optional AI-call traces and model usage metadata |

```mermaid
flowchart LR
    Browser[Browser editor] -->|HTTPS / JSON| API[Express API]
    API --> PG[(PostgreSQL)]
    API -->|enqueue job| Redis[(Redis / BullMQ)]
    Redis --> Worker[Workflow worker]
    Worker --> PG
    Worker -->|AI inference| AI[FastAPI AI engine]
    AI -->|model request| HF[Hugging Face Inference Providers]
    AI -. optional traces .-> LF[Langfuse]
    Worker -->|HTTP node request| External[Configured external API]
    Browser -->|poll execution status| API
```

## Workflow run path

1. The user edits a graph in the frontend. Saving sends the graph to the API, which stores a new immutable workflow version.
2. Running sends the workflow ID and manual trigger input to the execute endpoint. The API authenticates the user, checks workflow ownership, creates a pending execution and node records, and queues a BullMQ job.
3. The worker reads the job from Redis, loads the exact saved version from PostgreSQL, validates/schedules ready nodes, and executes them with bounded concurrency.
4. For AI nodes, the worker sends the node input and the user's decrypted provider token to the private AI engine. The AI engine calls Hugging Face and returns a validated result and usage data.
5. The worker stores node results, logs, usage, and the final execution status in PostgreSQL.
6. The frontend polls the execution endpoint and displays the latest status, logs, and node outputs.

## Authentication and secret boundaries

The API returns a short-lived access JWT to the frontend and sets a longer-lived refresh token in an HttpOnly cookie. The frontend sends the JWT as a Bearer token on protected requests. On an access-token `401`, it asks the refresh endpoint for a new JWT and retries the protected request once. The browser sends the refresh cookie only to the auth route allowed by its cookie path.

Hugging Face tokens and HTTP credential headers are encrypted by the backend before they are stored in PostgreSQL. Secret values are not returned to the browser after saving. The worker decrypts a credential only when executing a node owned by that user. The internal AI-engine key protects service-to-service requests and is separate from each user's model-provider token.

For route details, see the [API reference](api-spec.md). For durable records, see the [database schema](database-schema.md).
