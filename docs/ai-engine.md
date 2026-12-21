# AI Engine

The FastAPI AI service performs AI work for workflow nodes using Hugging Face's OpenAI-compatible Inference Providers API at `https://router.huggingface.co/v1`. Each application user supplies their own Hugging Face access token. The backend encrypts that token in PostgreSQL, and the browser never receives it back after saving. Langfuse tracing remains optional.

## Request path

1. The user queues a workflow run through the Express API.
2. BullMQ gives the run to the JavaScript worker.
3. When the scheduler reaches an AI node, the worker decrypts that user's token and sends it to FastAPI in `X-AI-Provider-Key`, alongside the internal `X-AI-Engine-Key`.
4. FastAPI selects the configured model, loads the task prompt, and calls Hugging Face Inference Providers.
5. The AI engine checks structured results and returns the result plus model, prompt version, token counts, reported cost, and latency.
6. The worker saves the node output and a `UsageRecord` in PostgreSQL.

The worker continues to own graph ordering, dependencies, branches, retries, and execution state. Python handles prompt assembly and model-provider communication.

## Local configuration

Copy `.env.example` to `.env`, then configure the internal key and model settings:

```dotenv
AI_ENGINE_API_KEY=<same-long-random-value-for-backend-worker-and-ai-engine>
HF_ROUTER_BASE_URL=https://router.huggingface.co/v1
HF_DEFAULT_MODEL=deepseek-ai/DeepSeek-R1:fastest
HF_CLASSIFY_MODEL=<optional-huggingface-model-id>
```

The Compose file passes the internal service key to both the worker and AI engine. Do not set a global `HF_TOKEN` in `.env`: each user saves their own token from the editor, and the API returns only whether one is configured. The backend needs `INTEGRATION_ENCRYPTION_KEY` to encrypt stored tokens. The AI engine's `/health` endpoint is a liveness check and does not make a provider request, so it can be healthy while no user has saved a token.

The model factory uses this order: node-level `model` override, task-specific environment setting (`HF_GENERATE_MODEL`, `HF_CLASSIFY_MODEL`, `HF_SUMMARIZE_MODEL`, or `HF_EXTRACT_MODEL`), then `HF_DEFAULT_MODEL`. Model IDs are read from environment variables instead of being embedded in Python code. The default in `.env.example` is an example Hugging Face Inference Providers model; choose a model available to your token.

To start the engine directly on a development machine:

```powershell
cd ai-engine
python -m pip install -e ".[dev]"
python -m uvicorn app.main:app --reload --port 8000
```

In that case, set `AI_ENGINE_URL=http://localhost:8000` and provide the same internal key to the backend worker.

## Internal endpoints

All inference routes require `X-AI-Engine-Key` and a user token in `X-AI-Provider-Key`; they use JSON request bodies. The key is carried in a header, never in node config or the inference body. `execution_id` is used for usage records and tracing. The optional `model` on a node overrides task-specific and global model defaults.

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

The provider adapter calls Hugging Face's [OpenAI-compatible chat completion API](https://huggingface.co/docs/inference-providers/en/index), using the router base URL `https://router.huggingface.co/v1` and bearer authentication. Token counts and cost are read from the response when present. Structured outputs use `response_format` with JSON Schema when supported by the selected model/provider. The service also parses and validates JSON locally.

## Langfuse AI observability

Set `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` in the root `.env`. The Compose file passes them only to the FastAPI AI engine. `LANGFUSE_BASE_URL` defaults to Langfuse Cloud; set it to your Langfuse server URL when self-hosting. Tracing is optional, so AI inference continues when the project keys are absent.

Each AI-node request creates a Langfuse trace with a `model-generation` observation. Calls from the same workflow execution share a Langfuse session ID, and observations include task, workflow execution ID, node ID, request ID, prompt version, model, latency, token usage, provider-reported cost, and safe error codes. Langfuse observes AI/provider calls; graph scheduling and non-AI node details remain in the platform's execution history. The configured Langfuse project receives internal user, execution, and node identifiers for filtering, but raw workflow content is omitted unless capture is enabled. The root output summarizes usage by default.

`LANGFUSE_CAPTURE_CONTENT` defaults to `false`. In that mode, raw workflow inputs, assembled prompts, and model outputs are not sent to Langfuse. Set it to `true` only if you want those contents in the trace and have reviewed the data privacy implications. `LANGFUSE_TRACING_ENVIRONMENT` labels traces such as `development` or `production`. For the current Python SDK v5, use Langfuse Cloud or a compatible self-hosted Langfuse server; see the [Langfuse Python SDK reference](https://python.reference.langfuse.com/langfuse) and [server compatibility guide](https://langfuse.com/docs/compatibility).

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
