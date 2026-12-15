import assert from "node:assert/strict";
import { test } from "node:test";
import { processWorkflowExecution } from "../src/modules/executions/execution-service.js";

function node(id, type, config = {}) {
  return { id, type, label: id, position: { x: 0, y: 0 }, config };
}

test("workflow worker persists AI usage with node output", async () => {
  const graph = {
    nodes: [node("trigger", "trigger.manual"), node("generate", "ai.generate", { prompt: "Summarize" })],
    edges: [{ id: "edge-1", source: "trigger", target: "generate" }],
  };
  const execution = {
    id: "execution-ai-1",
    workflowId: "workflow-1",
    workflowVersionId: "version-1",
    userId: "user-1",
    workflowVersion: { graphData: graph },
    triggerInput: { message: "The shipment is delayed" },
    status: "PENDING",
    startedAt: null,
    cancelRequestedAt: null,
    nodeExecutions: graph.nodes.map((workflowNode) => ({
      id: `run-${workflowNode.id}`,
      executionId: "execution-ai-1",
      nodeId: workflowNode.id,
      nodeType: workflowNode.type,
      status: "PENDING",
      retryCount: 0,
    })),
  };
  const logs = [];
  const usageUpserts = [];
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.AI_ENGINE_URL;
  const originalKey = process.env.AI_ENGINE_API_KEY;
  process.env.AI_ENGINE_URL = "http://ai-engine.test";
  process.env.AI_ENGINE_API_KEY = "test-internal-key";
  globalThis.fetch = async (_url, _options) => ({
    ok: true,
    json: async () => ({
      success: true,
      result: "Your shipment is delayed.",
      usage: {
        model: "test/model",
        prompt_version: "v1",
        input_tokens: 14,
        output_tokens: 7,
        estimated_cost: 0.00042,
        latency_ms: 35,
      },
    }),
  });

  const prisma = {
    workflowExecution: {
      findUnique: async ({ select }) => select
        ? { status: execution.status, cancelRequestedAt: execution.cancelRequestedAt }
        : execution,
      updateMany: async ({ where, data }) => {
        if (execution.status !== where.status) return { count: 0 };
        if (Object.hasOwn(where, "cancelRequestedAt") && where.cancelRequestedAt !== execution.cancelRequestedAt) return { count: 0 };
        Object.assign(execution, data);
        return { count: 1 };
      },
    },
    nodeExecution: {
      updateMany: async ({ where, data }) => {
        for (const item of execution.nodeExecutions) {
          if (where.executionId === execution.id && where.status.in.includes(item.status)) Object.assign(item, data);
        }
        return { count: 0 };
      },
      update: async ({ where, data }) => {
        const item = execution.nodeExecutions.find((entry) => entry.executionId === where.executionId_nodeId.executionId
          && entry.nodeId === where.executionId_nodeId.nodeId);
        Object.assign(item, data);
        return item;
      },
    },
    executionLog: {
      create: async ({ data }) => { logs.push(data); return data; },
    },
    usageRecord: {
      upsert: async (record) => { usageUpserts.push(record); return record.create; },
    },
  };

  try {
    const result = await processWorkflowExecution({ prisma, executionId: execution.id, triggerInput: execution.triggerInput });

    assert.equal(result.status, "COMPLETED");
    assert.equal(result.result.nodeStatuses.generate, "COMPLETED");
    assert.equal(execution.nodeExecutions.find((item) => item.nodeId === "generate").outputData, "Your shipment is delayed.");
    assert.equal(usageUpserts.length, 1);
    assert.deepEqual(usageUpserts[0].where.executionId_nodeId_attemptNumber, {
      executionId: "execution-ai-1",
      nodeId: "generate",
      attemptNumber: 0,
    });
    assert.equal(usageUpserts[0].create.model, "test/model");
    assert.equal(usageUpserts[0].create.inputTokens, 14);
    assert.equal(usageUpserts[0].create.outputTokens, 7);
    assert.equal(usageUpserts[0].create.estimatedCost.toString(), "0.00042");
    assert.equal(usageUpserts[0].create.latencyMs, 35);
    assert.equal(logs.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.AI_ENGINE_URL;
    else process.env.AI_ENGINE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.AI_ENGINE_API_KEY;
    else process.env.AI_ENGINE_API_KEY = originalKey;
  }
});
