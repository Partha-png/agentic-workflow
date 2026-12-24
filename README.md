# Agentic Workflow

<<<<<<< HEAD
Agentic Workflow is a visual platform for building and running AI-powered workflows. Connect trigger, AI, condition, HTTP, and output nodes in a browser-based editor; save the graph as a workflow version; then execute it through a background worker.

## What it includes

- A React and XYFlow editor for composing workflows without writing workflow code.
- Graph validation, conditional branches, bounded parallel scheduling, and versioned workflows.
- A Node.js API and a separate BullMQ worker backed by Redis.
- A Python FastAPI service for AI generation, classification, summarization, and structured extraction through Hugging Face Inference Providers.
- User-managed Hugging Face tokens and encrypted integration credentials.
- HTTP and signed webhook nodes, execution history, request limits, usage records, and optional Langfuse tracing.

## Services

| Service | Responsibility |
|---|---|
| Frontend | Workflow editor, authentication screens, configuration, and run results |
| Backend API | Authentication, workflow management, validation, execution requests, and integrations |
| Workflow worker | Queue processing and node scheduling/execution |
| AI engine | Prompting and communication with the model provider |
| PostgreSQL | Users, workflows, versions, executions, logs, usage, and credentials |
| Redis | BullMQ jobs and rate-limit counters |

See [the architecture guide](docs/architecture.md) for the request path between services.

## Run locally with Docker Compose

Requirements: Docker Desktop and a Hugging Face token with access to Inference Providers.

1. Copy `.env.example` to `.env`. Replace the local secret placeholders with development values and configure the required model settings.
2. Start the project from the repository root:

   ```bash
   docker compose up --build
   ```

   Compose starts PostgreSQL and Redis, applies database migrations, then starts the API, worker, AI engine, and frontend.

3. Open [http://localhost:5173](http://localhost:5173), create an account, save your Hugging Face token in the editor's AI provider settings, and create a workflow.

The backend health endpoints are [http://localhost:3000/health](http://localhost:3000/health) and [http://localhost:3000/ready](http://localhost:3000/ready). Stop the services with `docker compose down`.

## Documentation

- [Architecture and request flow](docs/architecture.md)
- [Frontend editor](docs/frontend.md)
- [Workflow engine and worker](docs/workflow-engine.md)
- [API reference](docs/api-spec.md)
- [Database schema and migrations](docs/database-schema.md)
- [AI engine, provider configuration, and Langfuse](docs/ai-engine.md)
- [Local deployment and operations](docs/deployment.md)
- [Project overview by component](PROJECT_STATUS.md)
=======
A visual platform for building and running AI workflows. Connect trigger, AI, condition, HTTP, webhook, and output nodes in a React editor, then run the saved graph asynchronously.

## Features

- Visual workflow builder using React and XYFlow, with graph validation and versioned workflows.
- DAG scheduler using Kahn's topological sort, conditional branches, bounded parallel execution, retries, cancellation, and recovery of completed nodes.
- Background workflow jobs with BullMQ and Redis; PostgreSQL stores workflows, executions, node results, and logs.
- Python FastAPI AI service using Hugging Face Inference Providers for text generation, classification, summarization, and structured extraction.
- Bring-your-own Hugging Face token, encrypted at rest with AES-256-GCM.
- HTTP and signed webhook integrations, request safeguards, and Langfuse AI tracing for latency, token usage, cost, and errors.

## Stack

React, XYFlow, Node.js, Express, Python, FastAPI, PostgreSQL, Prisma, Redis, BullMQ, Hugging Face Inference Providers, Langfuse, Docker Compose.

## Run locally

Requirements: Docker Desktop and a Hugging Face token with Inference Providers access.

1. Copy .env.example to .env and replace the local secret placeholders (AI_ENGINE_API_KEY, JWT_ACCESS_SECRET, and INTEGRATION_ENCRYPTION_KEY) with development secrets.
2. Start the services from the repository root:

   ~~~powershell
   docker compose up --build
   ~~~

   Compose starts PostgreSQL, Redis, the API, the workflow worker, the AI service, and the frontend. It applies database migrations before starting the API.

3. Open http://localhost:5173, create an account, and save your Hugging Face token in the AI provider settings. Then create, save, and run a workflow.

API health endpoints: http://localhost:3000/health and http://localhost:3000/ready. Stop local services with docker compose down.
>>>>>>> 65271bc357310699f23733d4cb070c0f735ae10b
