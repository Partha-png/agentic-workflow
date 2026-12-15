# Workflow Graph Engine

Milestones 4–6 implement graph parsing, validation, scheduling, and background execution.

## Graph processing

`parseWorkflowGraph` validates the graph's basic shape and builds:

- `nodesById` for direct node lookup.
- `adjacencyList`, mapping each node to downstream nodes.
- `reverseAdjacencyList`, mapping each node to upstream nodes.
- `dependencies`, containing the upstream node IDs each node waits for.

For `A -> B -> C`, adjacency is `A:[B], B:[C], C:[]`; dependencies are `A:[], B:[A], C:[B]`.

## Validation

The node registry defines the known node type, category, supported handles, and configuration schema. Validation checks the graph shape, IDs, node types, required configuration, trigger presence, valid handles, self-connections, endpoints, graph size, and cycles. The API returns errors and a topological order from `POST /api/v1/workflows/:id/validate`.

## Topological sorting

Kahn's algorithm counts each node's incoming edges, queues nodes with zero dependencies, then removes their outgoing edges as they are visited. If the result contains fewer nodes than the graph, at least one cycle exists. For example, `A -> B -> C` sorts as `[A, B, C]`; `A -> B -> A` is rejected as cyclic.

## Execution context

`createExecutionContext` creates per-run containers for workflow/execution IDs, trigger input, node outputs, node statuses, logs, and start time. The scheduler and worker populate these values during a run.

The registry describes node types and validation rules. The scheduler and executor run supported nodes, including AI nodes through the separate FastAPI service.

## Initial execution behavior (Milestone 5)

`runWorkflow` starts nodes whose dependencies are satisfied, with a configurable concurrency cap. It waits for an execution batch to finish before scheduling newly ready downstream nodes. A condition node uses a small safe comparison config (`field`, `operator`, `value`) and emits the `true` or `false` handle; nodes on the other branch become `SKIPPED`.

Manual trigger, condition, output, and AI nodes execute through their registered implementations; HTTP integration remains unimplemented. AI nodes call the FastAPI service described in [the AI engine guide](ai-engine.md). The authenticated execute endpoint stores a pending execution, then adds a BullMQ job with the execution ID as its deduplication key. A separate worker loads the immutable workflow version and persists run status, node inputs/outputs/errors, logs, and AI usage. Queue jobs retry up to three times with exponential backoff; completed nodes are restored from the database so a retry can continue from unfinished work. This is at-least-once job processing, so future integrations with external side effects must use idempotency keys of their own.

The execution API supports per-user history, detail, ordered logs, and cancellation. Pending jobs are removed from the queue when possible. Running jobs check for cancellation between scheduler batches and do not start additional nodes once a request is observed. A node already in the current batch is allowed to finish.
