# AI Engine

Milestone 7 adds a separate FastAPI service that performs AI work for workflow nodes. The background worker calls this service over the private Compose network; the browser never receives the OpenRouter key.

## Request path

1. The user queues a workflow run through the Express API.
2. BullMQ gives the run to the JavaScript worker.
3. When the scheduler reaches an AI node, it sends that node's input and configuration to FastAPI with `X-AI-Engine-Key`.
4. FastAPI selects the configured model, loads the task prompt, and calls OpenRouter.
5. The AI engine checks structured results and returns the result plus model, prompt version, token counts, reported cost, and latency.
6. The worker saves the node output and a `UsageRecord` in PostgreSQL.

The worker continues to own graph ordering, dependencies, branches, retries, and execution state. Python handles prompt assembly and model-provider communication.

## Local configuration

Copy `.env.example` to `.env`, then configure these values:

```dotenv
AI_ENGINE_API_KEY=<same-long-random-value-for-backend-worker-and-ai-engine>
OPENROUTER_API_KEY=<your-server-side-openrouter-key>
OPENROUTER_DEFAULT_MODEL=<provider/model-id>
OPENROUTER_CLASSIFY_MODEL=<optional-classification-model>
```

The Compose file passes the internal service key to both the worker and AI engine. Keep the OpenRouter key only in server-side environment configuration. The AI engine's `/health` endpoint is a liveness check and does not make a paid provider request, so it can be healthy while provider credentials are absent.

The model factory uses this order: node-level `model` override, task-specific environment setting (`OPENROUTER_GENERATE_MODEL`, `OPENROUTER_CLASSIFY_MODEL`, `OPENROUTER_SUMMARIZE_MODEL`, or `OPENROUTER_EXTRACT_MODEL`), then `OPENROUTER_DEFAULT_MODEL`.

To start the engine directly on a development machine:

```powershell
cd ai-engine
python -m pip install -e ".[dev]"
python -m uvicorn app.main:app --reload --port 8000
```

In that case, set `AI_ENGINE_URL=http://localhost:8000` and provide the same internal key to the backend worker.

## Internal endpoints

All inference routes require the `X-AI-Engine-Key` header and use JSON. `execution_id` is required for tracing provider metadata. The optional `model` on a node overrides task-specific and global model defaults.

| Method and path | Purpose | Extra request fields |
|---|---|---|
| `POST /internal/v1/inference/generate` | Generate text | Optional `prompt` |
| `POST /internal/v1/inference/classify` | Pick one supplied category | `categories` with 2–50 values |
| `POST /internal/v1/inference/summarize` | Summarize input | Optional `prompt` |
| `POST /internal/v1/inference/extract` | Extract schema-shaped JSON | Required `output_schema`; optional `prompt` |
| `GET /health` | Liveness check | None |

Example generation request:

```json
{
  "execution_id": "exec_123",
  "input": { "order": 42, "status": "delayed" },
  "prompt": "Write a short customer update"
}
```

Example extraction request:

```json
{
  "execution_id": "exec_123",
  "input": "Order 42 for Sam is delayed",
  "output_schema": {
    "type": "object",
    "properties": {
      "order_id": { "type": "integer" },
      "customer": { "type": "string" }
    },
    "required": ["order_id", "customer"],
    "additionalProperties": false
  }
}
```

Successful responses include `result` and `usage` (`model`, `prompt_version`, `input_tokens`, `output_tokens`, `estimated_cost`, and `latency_ms`). `estimated_cost` is nullable when the provider response does not contain a cost value. Output schemas are checked locally even when the provider supports structured output. Classification output must include a category from the caller's list and a confidence value from 0 to 1.

The provider adapter calls the [OpenRouter Chat Completions API](https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request?explorer=true). Token counts and cost are read from its usage data when present; see [OpenRouter's response guide](https://learn.openrouter.ai/courses/first-request/read-the-response). Structured-output support differs by provider/model, so the service also parses and validates the returned JSON against the requested schema; see [OpenRouter's structured-output guidance](https://openrouter.ai/blog/tutorials/structured-output-llm/).

## Node configuration

Select a node in the editor and enter a JSON object in its configuration field:

```json
{ "prompt": "Write a one-sentence summary" }
```

```json
{ "categories": ["support", "sales", "other"] }
```

```json
{ "outputSchema": { "type": "object", "properties": { "orderId": { "type": "integer" } }, "required": ["orderId"], "additionalProperties": false } }
```

All AI nodes accept an optional `model`. The node receives its upstream node's output as `input`; its returned result becomes the node's output and is passed to downstream nodes.

In the editor, open **Manual trigger input (JSON)** before running and enter the data you want the workflow to process. For example, connect a Manual trigger to an AI classify node configured with `{"categories":["support","sales","other"]}`, then use this input:

```json
{ "email": "I need help with my invoice" }
```

After the run finishes, **View node outputs** shows the AI result. The same input can be sent to the execute API as `{ "input": { ... } }`.

## Usage records and errors

For each successful AI node attempt, the worker upserts a record keyed by execution, node, and retry attempt. The record contains the model, prompt version, token counts, provider-reported cost when available, and measured latency. Execution detail exposes these records. Failed provider calls become failed node executions and can be retried by BullMQ according to the worker's retry policy.

Errors use a safe envelope: `{ "success": false, "error": { "code": "...", "message": "..." } }`. Provider secrets and raw upstream response bodies are not returned to the workflow client.
