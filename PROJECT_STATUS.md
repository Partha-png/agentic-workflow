# Project Overview

Agentic Workflow is a visual workflow automation platform. Users build a graph in the browser, save versioned workflows, and run them through a queue-backed execution service.

## Frontend

The React and Vite application uses XYFlow for the canvas. It supports workflow editing, node configuration, account authentication, manual execution, and viewing run results. The active application is in `frontend/`.

## Backend API

The Node.js and Express API handles authentication, workflow and version management, graph validation, execution requests, integrations, usage summaries, and health checks. Protected resources are scoped to the signed-in user.

## Workflow worker

The separate Node.js worker consumes BullMQ jobs from Redis. It loads the selected immutable workflow version, schedules ready nodes, records execution state and logs, and supports retries, cancellation, and recovery of completed node outputs.

## AI engine

The Python FastAPI service calls Hugging Face Inference Providers for text generation, classification, summarization, and structured extraction. Users provide their own Hugging Face tokens; the backend encrypts them before storing them. Optional Langfuse tracing records AI call metadata.

## Data and safeguards

PostgreSQL stores users, refresh-token hashes, workflows and versions, executions, node results, logs, usage records, and encrypted integration credentials. Redis backs the job queue and rate limits. The API and worker apply ownership checks, bounded concurrency, request limits, and HTTP destination safeguards.

## Deployment status

Docker Compose provides a local multi-service setup and applies Prisma migrations before the API starts. Production cloud deployment is not included as a completed setup. A production rollout still needs managed PostgreSQL and Redis, production secret management, public ingress and TLS, published images, monitoring, and live provider/integration checks.

## Component guides

- [Architecture and request flow](docs/architecture.md)
- [Frontend editor](docs/frontend.md)
- [Workflow engine and worker](docs/workflow-engine.md)
- [API reference](docs/api-spec.md)
- [Database schema](docs/database-schema.md)
- [AI engine and Langfuse](docs/ai-engine.md)
- [Local deployment and operations](docs/deployment.md)
