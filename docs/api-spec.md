# API Specification

All application APIs use the `/api/v1` prefix and JSON response envelopes. Successful responses use `{ "success": true, "data": {}, "message": "..." }` where applicable. Errors use `{ "success": false, "error": { "code": "...", "message": "..." } }`.

## Authentication

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/v1/auth/register` | `{ name, email, password }` | `201`, public user and short-lived access JWT; sets HttpOnly refresh cookie |
| POST | `/api/v1/auth/login` | `{ email, password }` | `200`, public user and access JWT; sets refresh cookie |
| POST | `/api/v1/auth/refresh` | none | `200`, rotates refresh cookie and returns new access JWT |
| POST | `/api/v1/auth/logout` | none | `200`, revokes presented refresh token and clears cookie |
| GET | `/api/v1/users/me` | none | Authenticated user's public account |

For `/users/me`, send `Authorization: Bearer <accessToken>`. Refresh cookies are HttpOnly, SameSite=Lax, scoped to `/api/v1/auth`, and Secure in production. Access tokens expire after 15 minutes. Refresh tokens default to 30 days; configure `REFRESH_TOKEN_TTL_DAYS`.

Registration and login inputs are validated with Zod. Passwords must contain 8–128 characters. Email is normalized to lowercase. Duplicate email returns `409`; invalid input returns `400`; invalid credentials or tokens return `401`.

## Service health

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Backend process liveness |
| GET | `/ready` | PostgreSQL, Redis, and AI-engine dependency readiness |

## Workflows

All workflow routes require `Authorization: Bearer <accessToken>`. Every database query is scoped to the authenticated user's ID.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/workflows` | Create a workflow and its first graph version |
| GET | `/api/v1/workflows` | List only the signed-in user's workflows |
| GET | `/api/v1/workflows/:id` | Load one owned workflow and its latest saved graph |
| POST | `/api/v1/workflows/:id/validate` | Validate a submitted graph or the latest saved graph and return a topological order |
| PUT | `/api/v1/workflows/:id` | Update workflow details; when `graph` is included, append a new immutable version |
| POST | `/api/v1/workflows/:id/versions` | Save a new immutable graph version |
| DELETE | `/api/v1/workflows/:id` | Delete an owned workflow and its versions |
| POST | `/api/v1/workflows/:id/execute` | Queue the latest saved version and return `202 Accepted` with a pending execution |

The execute endpoint accepts `{ "input": { ... } }` as the manual trigger input. Add an optional `Idempotency-Key` header (up to 128 characters) to make client retries return the same execution. Reusing a key for a different workflow version or input returns `409`.

## Executions

All execution routes require the bearer access token and return only the signed-in user's executions.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/executions?page=1&limit=20` | List execution history with pagination |
| GET | `/api/v1/executions/:id` | Read status, node runs, and logs for one execution |
| GET | `/api/v1/executions/:id/logs` | Read the ordered logs for one execution |
| POST | `/api/v1/executions/:id/cancel` | Cancel a pending run or request cancellation at the next scheduler boundary |

BullMQ retries failed jobs up to three attempts with exponential backoff. Completed nodes are reused on retry so downstream work can resume. A running node is allowed to finish before cancellation takes effect; the scheduler does not start another batch after it observes the cancellation request.

Create/update body shape:

```json
{
  "name": "New workflow",
  "description": "Optional description",
  "graph": {
    "nodes": [{
      "id": "node-1",
      "type": "trigger.manual",
      "label": "Manual trigger",
      "position": { "x": 200, "y": 120 },
      "config": {}
    }],
    "edges": []
  }
}
```

The API rejects duplicate node/edge IDs and edges pointing to missing nodes. The validation endpoint also checks node types/configuration, handles, triggers, self-connections, and cycles.

The execute endpoint uses the latest saved immutable graph version. Manual trigger, condition, output, and AI nodes are supported; HTTP integration nodes are not implemented yet. AI node configuration and the internal FastAPI endpoints are described in [the AI engine guide](ai-engine.md).

AI token and cost details are persisted per execution/node attempt and included in `GET /api/v1/executions/:id` under `usageRecords`.

## Internal AI engine

The worker calls the private FastAPI service; these routes are not browser-facing. Every inference request requires `X-AI-Engine-Key`.

| Method | Path | Request |
|---|---|---|
| POST | `/internal/v1/inference/generate` | `{ execution_id, input, prompt?, model? }` |
| POST | `/internal/v1/inference/classify` | `{ execution_id, input, categories, prompt?, model? }` |
| POST | `/internal/v1/inference/summarize` | `{ execution_id, input, prompt?, model? }` |
| POST | `/internal/v1/inference/extract` | `{ execution_id, input, output_schema, prompt?, model? }` |

Successful responses return `{ success, result, usage }`; the AI engine guide documents the fields and examples.
