import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWorkflowGraph } from "../src/workflow-engine/parser/parse-workflow-graph.js";
import { topologicalSort } from "../src/workflow-engine/graph/topological-sort.js";
import { validateWorkflowGraph } from "../src/workflow-engine/validator/validate-workflow-graph.js";
import { getNodeDefinition, listNodeTypes } from "../src/workflow-engine/registry/node-registry.js";
import { createExecutionContext } from "../src/workflow-engine/state/create-execution-context.js";
import { executeNode } from "../src/workflow-engine/executor/execute-node.js";
import { runWorkflow } from "../src/workflow-engine/scheduler/run-workflow.js";

function node(id, type, config = {}) {
  return { id, type, label: id, position: { x: 0, y: 0 }, config };
}

function edge(id, source, target) {
  return { id, source, target };
}

test("parser builds forward, reverse, and dependency indexes", () => {
  const graph = {
    nodes: [node("start", "trigger.manual"), node("ai", "ai.generate", { prompt: "Summarize" }), node("done", "output.log")],
    edges: [edge("e1", "start", "ai"), edge("e2", "ai", "done")],
  };
  const parsed = parseWorkflowGraph(graph);
  assert.deepEqual(parsed.adjacencyList.get("start"), ["ai"]);
  assert.deepEqual(parsed.reverseAdjacencyList.get("ai"), ["start"]);
  assert.deepEqual(parsed.dependencies.get("done"), ["ai"]);
  assert.equal(parsed.nodesById.get("ai").config.prompt, "Summarize");
});

test("Kahn sorting orders dependencies and identifies cycles", () => {
  const acyclic = new Map([ ["start", ["middle"]], ["middle", ["end"]], ["end", []] ]);
  assert.deepEqual(topologicalSort(acyclic), { order: ["start", "middle", "end"], hasCycle: false, blockedNodeIds: [] });

  const cyclic = new Map([ ["a", ["b"]], ["b", ["a"]] ]);
  const result = topologicalSort(cyclic);
  assert.equal(result.hasCycle, true);
  assert.deepEqual(result.blockedNodeIds.sort(), ["a", "b"]);
});

test("validator checks trigger, node type, config, handles, and self-connections", () => {
  const valid = validateWorkflowGraph({
    nodes: [node("start", "trigger.manual"), node("ai", "ai.generate", { prompt: "Summarize" })],
    edges: [edge("e1", "start", "ai")],
  });
  assert.equal(valid.isValid, true);
  assert.deepEqual(valid.topologicalOrder, ["start", "ai"]);

  const missingPrompt = validateWorkflowGraph({ nodes: [node("start", "trigger.manual"), node("ai", "ai.generate")], edges: [] });
  assert.equal(missingPrompt.errors.some((item) => item.code === "INVALID_NODE_CONFIG" && item.nodeId === "ai"), true);

  const unknownType = validateWorkflowGraph({ nodes: [node("start", "trigger.manual"), node("other", "unknown.type")], edges: [] });
  assert.equal(unknownType.errors.some((item) => item.code === "UNKNOWN_NODE_TYPE"), true);

  const selfLoop = validateWorkflowGraph({ nodes: [node("start", "trigger.manual")], edges: [edge("loop", "start", "start")] });
  assert.equal(selfLoop.errors.some((item) => item.code === "SELF_CONNECTION"), true);

  const invalidHandle = validateWorkflowGraph({
    nodes: [node("start", "trigger.manual"), node("ai", "ai.generate", { prompt: "Summarize" })],
    edges: [{ ...edge("bad-handle", "start", "ai"), sourceHandle: "missing-output" }],
  });
  assert.equal(invalidHandle.errors.some((item) => item.code === "INVALID_SOURCE_HANDLE"), true);

  const missingTrigger = validateWorkflowGraph({ nodes: [node("log", "output.log")], edges: [] });
  assert.equal(missingTrigger.errors.some((item) => item.code === "MISSING_TRIGGER"), true);

  const unreachable = validateWorkflowGraph({
    nodes: [node("start", "trigger.manual"), node("orphan", "output.log")],
    edges: [],
  });
  assert.equal(unreachable.errors.some((item) => item.code === "UNREACHABLE_NODE"), true);
});

test("registry describes editor node types and context keeps per-run state", () => {
  assert.equal(getNodeDefinition("trigger.manual").kind, "trigger");
  assert.equal(listNodeTypes().length, 8);
  const context = createExecutionContext({ workflowId: "wf-1", executionId: "run-1", triggerInput: { text: "hello" } });
  context.nodeOutputs.set("start", { accepted: true });
  context.nodeStatuses.set("start", "completed");
  assert.equal(context.triggerInput.text, "hello");
  assert.deepEqual(context.nodeOutputs.get("start"), { accepted: true });
  assert.equal(context.nodeStatuses.get("start"), "completed");
});

test("scheduler waits for dependencies and runs independent nodes concurrently", async () => {
  const graph = {
    nodes: [node("trigger", "trigger.manual"), node("left", "output.log"), node("right", "output.log")],
    edges: [edge("left-edge", "trigger", "left"), edge("right-edge", "trigger", "right")],
  };
  let running = 0;
  let maximumRunning = 0;
  const result = await runWorkflow({
    graph,
    workflowId: "wf-1",
    executionId: "run-1",
    triggerInput: { value: 7 },
    concurrency: 2,
    hooks: {
      onNodeStarted: async () => {
        running += 1;
        maximumRunning = Math.max(maximumRunning, running);
        await new Promise((resolve) => setTimeout(resolve, 10));
      },
      onNodeCompleted: () => { running -= 1; },
    },
  });
  assert.equal(result.status, "COMPLETED");
  assert.equal(maximumRunning, 2);
  assert.deepEqual(result.nodeOutputs.left, { value: 7 });
  assert.deepEqual(result.nodeOutputs.right, { value: 7 });
});

test("condition nodes execute only the selected branch", async () => {
  const graph = {
    nodes: [
      node("trigger", "trigger.manual"),
      node("condition", "logic.condition", { field: "approved", operator: "equals", value: true }),
      node("yes", "output.log", { message: "approved" }),
      node("no", "output.log", { message: "rejected" }),
    ],
    edges: [
      edge("to-condition", "trigger", "condition"),
      { ...edge("yes-edge", "condition", "yes"), sourceHandle: "true" },
      { ...edge("no-edge", "condition", "no"), sourceHandle: "false" },
    ],
  };
  const result = await runWorkflow({
    graph,
    workflowId: "wf-2",
    executionId: "run-2",
    triggerInput: { approved: true },
  });
  assert.equal(result.status, "COMPLETED");
  assert.equal(result.nodeStatuses.yes, "COMPLETED");
  assert.equal(result.nodeStatuses.no, "SKIPPED");
});

test("scheduler skips queued nodes after cancellation is requested", async () => {
  const graph = {
    nodes: [node("trigger", "trigger.manual"), node("first", "output.log"), node("second", "output.log")],
    edges: [edge("to-first", "trigger", "first"), edge("to-second", "trigger", "second")],
  };
  let cancellationChecks = 0;
  const result = await runWorkflow({
    graph,
    workflowId: "wf-cancel",
    executionId: "run-cancel",
    triggerInput: { ok: true },
    concurrency: 1,
    shouldCancel: async () => ++cancellationChecks > 1,
  });
  assert.equal(result.status, "CANCELLED");
  assert.equal(result.nodeStatuses.trigger, "COMPLETED");
  assert.equal(result.nodeStatuses.first, "SKIPPED");
  assert.equal(result.nodeStatuses.second, "SKIPPED");
});

test("scheduler resumes from persisted completed nodes", async () => {
  const graph = {
    nodes: [
      node("trigger", "trigger.manual"),
      node("condition", "logic.condition", { field: "approved", operator: "equals", value: true }),
      node("retry", "output.log"),
      node("skipped", "output.log"),
    ],
    edges: [
      edge("to-condition", "trigger", "condition"),
      { ...edge("to-retry", "condition", "retry"), sourceHandle: "true" },
      { ...edge("to-skipped", "condition", "skipped"), sourceHandle: "false" },
    ],
  };
  const startedNodeIds = [];
  const result = await runWorkflow({
    graph,
    workflowId: "wf-retry",
    executionId: "run-retry",
    triggerInput: { count: 1 },
    completedNodeOutputs: {
      trigger: { approved: true },
      condition: { matched: true, branch: "true", value: { approved: true } },
    },
    hooks: { onNodeStarted: (startedNode) => startedNodeIds.push(startedNode.id) },
  });
  assert.equal(result.status, "COMPLETED", JSON.stringify(result.validation?.errors));
  assert.deepEqual(startedNodeIds, ["retry"]);
  assert.equal(result.nodeStatuses.skipped, "SKIPPED");
  assert.deepEqual(result.nodeOutputs.retry, {
    matched: true,
    branch: "true",
    value: { approved: true },
  });
});

test("AI nodes call the internal AI engine and report usage", async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.AI_ENGINE_URL;
  const originalKey = process.env.AI_ENGINE_API_KEY;
  let requestUrl;
  let requestOptions;
  const reportedUsage = [];

  process.env.AI_ENGINE_URL = "http://ai-engine.test/";
  process.env.AI_ENGINE_API_KEY = "test-internal-key";
  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return {
      ok: true,
      json: async () => ({
        success: true,
        result: { category: "support", confidence: 0.98 },
        usage: { model: "test/model", prompt_version: "v1", input_tokens: 12, output_tokens: 8, estimated_cost: 0.00042, latency_ms: 4 },
      }),
    };
  };

  try {
    const result = await executeNode(
      node("classify", "ai.classify", { categories: ["support", "sales"] }),
      { subject: "I need help" },
      { executionId: "execution-1" },
      { onUsage: async (nodeId, usage) => reportedUsage.push({ nodeId, usage }) },
    );

    assert.equal(requestUrl, "http://ai-engine.test/internal/v1/inference/classify");
    assert.equal(requestOptions.headers["x-ai-engine-key"], "test-internal-key");
    assert.deepEqual(JSON.parse(requestOptions.body), {
      execution_id: "execution-1",
      input: { subject: "I need help" },
      categories: ["support", "sales"],
    });
    assert.deepEqual(result, { category: "support", confidence: 0.98 });
    assert.equal(reportedUsage[0].nodeId, "classify");
    assert.equal(reportedUsage[0].usage.estimated_cost, 0.00042);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.AI_ENGINE_URL;
    else process.env.AI_ENGINE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.AI_ENGINE_API_KEY;
    else process.env.AI_ENGINE_API_KEY = originalKey;
  }
});
