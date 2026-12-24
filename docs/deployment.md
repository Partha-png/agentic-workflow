# Local Deployment and Operations

Docker Compose runs the application locally as separate services. The Compose file is at the repository root and uses the repository's `.env` file for configurable values.

## Start and stop

1. Copy `.env.example` to `.env` and replace the local secret placeholders. Set a Hugging Face model/provider configuration; each application user saves their own Hugging Face token in the editor.
2. From the repository root, build and start the services:

   ```bash
   docker compose up --build
   ```

3. Open `http://localhost:5173`. The backend is available through the frontend's `/api` proxy and directly at `http://localhost:3000` for local API tools.
4. Stop the services with `docker compose down`. This preserves named database and Redis volumes unless they are explicitly removed.

## Compose services

| Service | Purpose |
|---|---|
| `frontend` | Vite development server and browser app |
| `backend` | Express API |
| `backend-migrate` | One-shot Prisma migration deployment that runs before the API |
| `workflow-worker` | BullMQ consumer and workflow scheduler |
| `ai-engine` | FastAPI model-provider service |
| `postgres` | Durable relational data |
| `redis` | Queue and rate-limit storage |

Containers address each other by Compose service name. For example, the backend connects to `postgres:5432` and `redis:6379`; these are container-network addresses, independent of any host port mapping. The worker calls `backend:3000` and `ai-engine:8000` on the Compose network.

## Migrations

Compose runs `prisma migrate deploy` in `backend-migrate` before the API starts. The one-shot container exits successfully after applying migrations; an `Exited (0)` status is expected. For a new development migration, start PostgreSQL and run `npm run prisma:migrate:dev` from `backend/`. The database schema and migration commands are described in [the database guide](database-schema.md).

## Source changes during development

The backend and worker services run their nodemon scripts and bind-mount `./backend/src` into `/app/src`. JavaScript edits under `backend/src` should restart those processes without rebuilding the image. If file notifications do not reach nodemon under Docker/WSL, polling mode (`nodemon --legacy-watch`) is a common workaround.

The frontend service runs Vite, but the current Compose service does not bind-mount `./frontend`. Vite therefore sees the image's copy of the source rather than later host edits. To get browser hot updates without a separate Compose override, add these mounts directly to the `frontend` service in the root `docker-compose.yml`:

```yaml
volumes:
  - ./frontend:/app
  - /app/node_modules
```

The first mount shares source files with the container; the second keeps container-installed packages available. Recreate the frontend service after changing its Compose mounts. Rebuild a service when changing its Dockerfile or dependencies in `package.json`.

## Configuration and secrets

Configuration variables and local defaults are listed in `.env.example`. Important values include:

- `JWT_ACCESS_SECRET` for signing access tokens.
- `INTEGRATION_ENCRYPTION_KEY` for stored user credentials. Keep it stable so existing encrypted values remain readable.
- `AI_ENGINE_API_KEY` shared by the worker and AI engine for internal service authentication.
- `HF_ROUTER_BASE_URL` and `HF_DEFAULT_MODEL` for Hugging Face Inference Providers.
- `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, and optional `LANGFUSE_BASE_URL` for AI tracing.
- `WEBHOOK_SIGNING_SECRET` and `WEBHOOK_BASE_URL` for inbound webhook URLs.

Use development values locally. Do not use the example secrets in a public deployment.

## Production deployment

The repository supplies local Docker Compose configuration, not a completed cloud deployment. A production environment still needs published images, managed PostgreSQL and Redis, managed secrets, TLS/public ingress, production environment configuration, backups, monitoring/alerts, and live verification of model-provider and external API calls.
