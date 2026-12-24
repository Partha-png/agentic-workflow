# Workflow Engine and Worker

<<<<<<< HEAD
The workflow engine validates a saved graph, schedules nodes when their dependencies are satisfied, and records the result of each node. The API accepts execution requests; a separate worker processes them from the BullMQ queue.
=======

>>>>>>> 65271bc357310699f23733d4cb070c0f735ae10b

## Graph representation

A workflow version stores a graph with `nodes` and `edges`. Each node has an ID, type, label, position, and JSON configuration. Edges connect node IDs and may identify an output handle, such as the `true` or `false` branch of a condition node.

`parseWorkflowGraph` builds indexes used during validation and execution:

- `nodesById` for direct node lookup.
- `adjacencyList` for downstream nodes.
- `reverseAdjacencyList` for upstream nodes.
- `dependencies` for the upstream node IDs each node must wait for.

For `A -> B -> C`, adjacency is `A:[B], B:[C], C:[]`; dependencies are `A:[], B:[A], C:[B]`.

## Validation and ordering

The node registry defines supported node types, categories, handles, and configuration schemas. Validation checks graph shape, unique IDs, node types and configuration, trigger count, edge endpoints and handles, self-connections, graph size, and cycles.

Kahn's topological sort counts incoming edges, then repeatedly removes nodes with no remaining dependencies. For `A -> B -> C`, the order is `[A, B, C]`. A cycle such as `A -> B -> A` leaves nodes unprocessed and is rejected.

The authenticated `POST /api/v1/workflows/:id/validate` route returns validation errors and, for a valid graph, a topological order.

## Scheduling and node results

The scheduler starts ready nodes up to the configured node-concurrency limit. A node becomes ready after all required upstream nodes finish. A condition node compares its configured field, operator, and value, then selects its `true` or `false` handle. Nodes on the other branch are recorded as `SKIPPED`.

The per-run execution context holds workflow and execution IDs, trigger input, node outputs and statuses, logs, and timing. Node inputs are assembled from trigger input and upstream outputs. Completed node outputs are persisted and can be restored when a queued job retries, so a retry can continue from unfinished work.

## Queue and worker lifecycle

1. The authenticated execute endpoint checks ownership and selects the latest saved workflow version.
2. The API creates a `PENDING` execution and its pending node records in PostgreSQL.
3. The API adds a BullMQ job to Redis, using the execution ID as the job ID, then returns the execution to the frontend.
4. The worker loads that immutable workflow version and runs the scheduler.
5. The worker persists node inputs, outputs, errors, status changes, logs, and AI usage in PostgreSQL.
6. The frontend polls the execution detail endpoint for updated state and results.

BullMQ retries failed jobs up to three attempts with exponential backoff. Per-user idempotency keys make repeated execute requests return the existing execution when the request is identical. Reusing a key with different workflow/input details is rejected.

Cancellation removes a queued job when possible. A running execution checks for cancellation between scheduler batches and stops starting new nodes after it observes the request. Nodes already running in the current batch are allowed to finish.

Queue processing is at-least-once. Nodes that cause external side effects use a stable idempotency key derived from the execution and node IDs; an external service must honor that key to prevent duplicate effects.

## Supported node behavior

- **Manual trigger:** starts from JSON submitted to the execute endpoint.
- **Webhook trigger:** starts from a signed inbound URL; the JSON request body becomes trigger input.
- **AI nodes:** call the FastAPI service for generation, classification, summarization, or extraction.
- **Condition:** chooses a branch based on an upstream value.
- **HTTP request:** sends a bounded outbound request and returns response metadata/body as node data.
- **Output/log:** records a readable result in the execution log.

See [the API reference](api-spec.md) for request shapes and [the AI engine guide](ai-engine.md) for model calls.
