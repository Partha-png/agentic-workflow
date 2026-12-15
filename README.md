# AI Workflow Automation Platform

Milestones 1–7 implement the local services, authentication, visual workflow editor, graph execution, background processing, and AI inference. HTTP integrations and production deployment are later milestones.

## Local development

1. Copy `.env.example` to `.env` and set `AI_ENGINE_API_KEY`, `OPENROUTER_API_KEY`, and `OPENROUTER_DEFAULT_MODEL` to enable AI nodes.
2. Run `docker compose up --build` from the repository root.
3. Open the frontend at <http://localhost:5173>.
4. Check backend liveness at <http://localhost:3000/health> and readiness at <http://localhost:3000/ready>.
5. Check the AI engine at <http://localhost:8000/health>.

Compose starts React/Vite, Express, the FastAPI AI engine, a BullMQ worker, PostgreSQL, and Redis. A one-shot migration service applies Prisma migrations before the API starts. The backend readiness endpoint checks PostgreSQL, Redis, and the AI engine.

The credentials in `.env.example` are for local development only. Replace them for any non-local deployment. The Compose migration service applies checked-in Prisma migrations before starting the API.

## Authentication API

- `POST /api/v1/auth/register` — create an account. Returns an access token and sets an HttpOnly refresh-token cookie.
- `POST /api/v1/auth/login` — authenticate with email and password.
- `POST /api/v1/auth/refresh` — rotate the refresh token and issue a new access token.
- `POST /api/v1/auth/logout` — revoke the presented refresh token and clear the cookie.
- `GET /api/v1/users/me` — return the authenticated account; send `Authorization: Bearer <accessToken>`.

Passwords are stored as bcrypt hashes. Refresh tokens are random opaque values; only their SHA-256 hashes are stored in PostgreSQL. Access tokens are short-lived JWTs. Set a unique `JWT_ACCESS_SECRET` (at least 32 characters) and use HTTPS in production.

## Workflow editor

After signing in, create a workflow, drag node types onto the canvas, connect them, select a node to edit its label/configuration, then choose **Save workflow**. Saved workflows appear in the left list and can be reopened. Each graph save creates an immutable workflow version. Runs are queued by BullMQ; the editor polls execution history for the result. AI node setup examples and internal API details are in [docs/ai-engine.md](docs/ai-engine.md).


## Stop services

Run `docker compose down`. Persistent local database and Redis data live in named Compose volumes.
