# Database Schema

PostgreSQL stores account and session data, workflow graphs and versions, execution history, AI usage, and encrypted integration credentials. The Prisma data model is in `backend/prisma/schema.prisma`; versioned SQL migrations are in `backend/prisma/migrations/`.

## Relationships

```mermaid
erDiagram
    USER ||--o{ REFRESH_TOKEN : owns
    USER ||--o{ WORKFLOW : owns
    WORKFLOW ||--o{ WORKFLOW_VERSION : versions
    USER ||--o{ WORKFLOW_EXECUTION : starts
    WORKFLOW ||--o{ WORKFLOW_EXECUTION : runs
    WORKFLOW_VERSION ||--o{ WORKFLOW_EXECUTION : snapshots
    WORKFLOW_EXECUTION ||--o{ NODE_EXECUTION : contains
    WORKFLOW_EXECUTION ||--o{ EXECUTION_LOG : records
    WORKFLOW_EXECUTION ||--o{ USAGE_RECORD : measures
    USER ||--o{ USAGE_RECORD : incurs
    USER ||--o{ INTEGRATION_CREDENTIAL : owns
    USER {
      string id PK
      string email UK
      string passwordHash
      string name
      enum role
      datetime createdAt
      datetime updatedAt
    }
    REFRESH_TOKEN {
      string id PK
      string userId FK
      string tokenHash UK
      datetime expiresAt
      datetime revokedAt
      datetime createdAt
    }
    WORKFLOW {
      string id PK
      string userId FK
      string name
      string description
      enum status
      datetime createdAt
      datetime updatedAt
    }
    WORKFLOW_VERSION {
      string id PK
      string workflowId FK
      int versionNumber
      json graphData
      datetime createdAt
    }
    WORKFLOW_EXECUTION {
      string id PK
      string workflowId FK
      string workflowVersionId FK
      string userId FK
      enum status
      string idempotencyKey
      json triggerInput
      datetime cancelRequestedAt
      datetime startedAt
      datetime completedAt
    }
    NODE_EXECUTION {
      string id PK
      string executionId FK
      string nodeId
      string nodeType
      enum status
      json inputData
      json outputData
      string errorMessage
    }
    EXECUTION_LOG {
      string id PK
      string executionId FK
      string nodeId
      string level
      string message
      datetime createdAt
    }
    USAGE_RECORD {
      string id PK
      string userId FK
      string executionId FK
      string nodeId
      int attemptNumber
      string model
      string promptVersion
      int inputTokens
      int outputTokens
      decimal estimatedCost
      int latencyMs
      datetime createdAt
    }
    INTEGRATION_CREDENTIAL {
      string id PK
      string userId FK
      string name
      string provider?
      string encryptedHeaders
      datetime createdAt
      datetime updatedAt
    }
```

Emails are normalized to lowercase before insert and protected by a unique index. Passwords are bcrypt hashes. Refresh token values are random and sent only in an HttpOnly cookie; the database stores their SHA-256 hashes. Deleting a user cascades to their refresh token records and workflows. Each graph save creates an immutable `WorkflowVersion`.

Each execution points to the exact workflow version it ran. Node state, inputs/outputs, and logs are stored under that execution so later graph edits do not rewrite execution history. Per-user idempotency keys prevent duplicate requests from creating duplicate runs. Execution status can be `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, or `CANCELLED`.

Successful AI node attempts create a `UsageRecord` linked to their user and workflow execution. A unique execution/node/attempt key makes usage persistence safe to retry. `estimatedCost` stores the provider-reported cost when available and is nullable when the provider omits it.

`IntegrationCredential` stores HTTP headers and Hugging Face API tokens encrypted with AES-256-GCM. `provider` is null for HTTP credentials and `huggingface` for a user's model-provider token. The API returns only metadata and whether the token is configured; the worker decrypts it only for an AI node and only for the execution owner. `INTEGRATION_ENCRYPTION_KEY` must remain stable so stored credentials stay readable.

Apply migrations with `npm run prisma:migrate` from `backend/`. Development migrations can be created with `npm run prisma:migrate:dev` when a PostgreSQL database is available. Compose runs `prisma migrate deploy` in a one-shot migration service before the API starts.
