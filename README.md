# Agentic Workflow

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
