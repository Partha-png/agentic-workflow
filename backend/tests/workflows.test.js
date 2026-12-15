import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Prisma } from "@prisma/client";
import { createAccessToken } from "../src/modules/auth/tokens.js";
import { createApp } from "../src/app.js";

const secret = "test-workflow-access-secret-at-least-32-chars";
const users = [
  { id: "user-a", email: "a@example.com", name: "Alice", role: "USER" },
  { id: "user-b", email: "b@example.com", name: "Bob", role: "USER" },
];
const workflows = [];
const versions = [];
const executions = [];
const nodeExecutions = [];
const executionLogs = [];
const queuedJobs = new Map();
let nextId = 1;
let apiServer;
let apiUrl;

function matchWorkflow(where) {
  return workflows.find((workflow) => workflow.id === where.id && workflow.userId === where.userId) || null;
}

function withVersions(workflow, take) {
  const savedVersions = versions.filter((version) => version.workflowId === workflow.id)
    .sort((left, right) => right.versionNumber - left.versionNumber);
  return { ...workflow, versions: take ? savedVersions.slice(0, take) : savedVersions };
}

function withExecution(execution, include = {}) {
  if (!execution) return null;
  const result = { ...execution };
  if (include.nodeExecutions) result.nodeExecutions = nodeExecutions.filter((item) => item.executionId === execution.id);
  if (include.logs) result.logs = executionLogs.filter((item) => item.executionId === execution.id);
  if (include.workflow) result.workflow = workflows.find((item) => item.id === execution.workflowId) || null;
  return result;
}

const prisma = {
  $queryRaw: async () => [{ result: 1 }],
  $transaction: async (callback) => callback(prisma),
  user: {
    findUnique: async ({ where }) => users.find((user) => user.id === where.id) || null,
  },
  workflow: {
    create: async ({ data }) => {
      const workflow = {
        id: `workflow-${nextId++}`, userId: data.userId, name: data.name,
        description: data.description, status: "DRAFT", createdAt: new Date(), updatedAt: new Date(),
      };
      workflows.push(workflow);
      versions.push({ id: `version-${nextId++}`, workflowId: workflow.id, versionNumber: 1, graphData: data.versions.create.graphData });
      return withVersions(workflow, 1);
    },
    findMany: async ({ where }) => workflows.filter((workflow) => workflow.userId === where.userId).map((workflow) => withVersions(workflow, 1)),
    findFirst: async ({ where, include }) => {
      const workflow = matchWorkflow(where);
      return workflow && include ? withVersions(workflow, include.versions.take) : workflow;
    },
    update: async ({ where, data }) => {
      const workflow = workflows.find((item) => item.id === where.id);
      Object.assign(workflow, Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)), { updatedAt: new Date() });
      return workflow;
    },
    deleteMany: async ({ where }) => {
      const index = workflows.findIndex((workflow) => workflow.id === where.id && workflow.userId === where.userId);
      if (index < 0) return { count: 0 };
      workflows.splice(index, 1);
      return { count: 1 };
    },
  },
  workflowVersion: {
    findFirst: async ({ where }) => versions.filter((version) => version.workflowId === where.workflowId).sort((a, b) => b.versionNumber - a.versionNumber)[0] || null,
    create: async ({ data }) => {
      const version = { id: `version-${nextId++}`, ...data, createdAt: new Date() };
      versions.push(version);
      return version;
    },
  },
  workflowExecution: {
    create: async ({ data }) => {
      const execution = {
        id: `execution-${nextId++}`,
        workflowId: data.workflowId,
        workflowVersionId: data.workflowVersionId,
        userId: data.userId,
        idempotencyKey: data.idempotencyKey,
        triggerInput: data.triggerInput === Prisma.JsonNull ? null : data.triggerInput,
        status: data.status,
        cancelRequestedAt: null,
        createdAt: new Date(),
        startedAt: null,
        completedAt: null,
        errorMessage: null,
      };
      executions.push(execution);
      for (const node of data.nodeExecutions.create) {
        nodeExecutions.push({ id: `node-execution-${nextId++}`, executionId: execution.id, ...node, retryCount: 0 });
      }
      return withExecution(execution);
    },
    findFirst: async ({ where, include }) => {
      const execution = executions.find((item) => Object.entries(where).every(([key, value]) => item[key] === value)) || null;
      return withExecution(execution, include || {});
    },
    findUnique: async ({ where, include }) => withExecution(executions.find((item) => item.id === where.id) || null, include || {}),
    findMany: async ({ where, include, skip = 0, take = 20 }) => executions
      .filter((item) => Object.entries(where || {}).every(([key, value]) => item[key] === value))
      .slice(skip, skip + take)
      .map((item) => withExecution(item, include || {})),
    count: async ({ where }) => executions.filter((item) => Object.entries(where || {}).every(([key, value]) => item[key] === value)).length,
    update: async ({ where, data, include }) => {
      const execution = executions.find((item) => item.id === where.id);
      Object.assign(execution, data);
      return withExecution(execution, include || {});
    },
    updateMany: async ({ where, data }) => {
      const matching = executions.filter((item) => Object.entries(where).every(([key, value]) => {
        if (key === "status" && typeof value === "object" && value.in) return value.in.includes(item.status);
        return item[key] === value;
      }));
      for (const item of matching) Object.assign(item, data);
      return { count: matching.length };
    },
  },
  nodeExecution: {
    updateMany: async ({ where, data }) => {
      const matching = nodeExecutions.filter((item) => item.executionId === where.executionId && item.status === where.status);
      for (const item of matching) Object.assign(item, data);
      return { count: matching.length };
    },
  },
  executionLog: {
    findMany: async ({ where }) => executionLogs.filter((item) => item.executionId === where.executionId),
    create: async ({ data }) => {
      const log = { id: `execution-log-${nextId++}`, ...data, createdAt: new Date() };
      executionLogs.push(log);
      return log;
    },
  },
};

before(async () => {
  const workflowQueue = {
    add: async (name, data, options) => {
      if (!queuedJobs.has(options.jobId)) queuedJobs.set(options.jobId, { id: options.jobId, name, data });
      return queuedJobs.get(options.jobId);
    },
    getJob: async (id) => queuedJobs.has(id) ? { remove: async () => queuedJobs.delete(id) } : null,
  };
  const app = createApp({ prisma, redisClient: { ping: async () => "PONG" }, aiEngineUrl: "http://127.0.0.1:1", accessTokenSecret: secret, workflowQueue });
  apiServer = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => apiServer.once("listening", resolve));
  apiUrl = `http://127.0.0.1:${apiServer.address().port}`;
});

after(async () => new Promise((resolve) => apiServer.close(resolve)));

test("workflow graphs save as versions and remain scoped to their owner", async () => {
  const aliceToken = createAccessToken(users[0], secret);
  const bobToken = createAccessToken(users[1], secret);
  const graph = {
    nodes: [{ id: "start", type: "trigger.manual", label: "Start", position: { x: 12, y: 30 }, config: { value: "kept" } }],
    edges: [],
  };

  const createResponse = await fetch(`${apiUrl}/api/v1/workflows`, {
    method: "POST", headers: { authorization: `Bearer ${aliceToken}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "My workflow", graph }),
  });
  assert.equal(createResponse.status, 201);
  const created = (await createResponse.json()).data.workflow;
  assert.equal(created.versions[0].graphData.nodes[0].config.value, "kept");

  const validationResponse = await fetch(`${apiUrl}/api/v1/workflows/${created.id}/validate`, {
    method: "POST", headers: { authorization: `Bearer ${aliceToken}`, "content-type": "application/json" },
    body: JSON.stringify({ graph }),
  });
  assert.equal(validationResponse.status, 200);
  assert.equal((await validationResponse.json()).data.isValid, true);

  const updateResponse = await fetch(`${apiUrl}/api/v1/workflows/${created.id}`, {
    method: "PUT", headers: { authorization: `Bearer ${aliceToken}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "Renamed workflow", graph }),
  });
  assert.equal(updateResponse.status, 200);
  assert.equal((await updateResponse.json()).data.workflow.versions[0].versionNumber, 2);

  const executeHeaders = { authorization: `Bearer ${aliceToken}`, "content-type": "application/json", "Idempotency-Key": "run-request-1" };
  const executeResponse = await fetch(`${apiUrl}/api/v1/workflows/${created.id}/execute`, {
    method: "POST", headers: executeHeaders, body: JSON.stringify({ input: { approved: true } }),
  });
  assert.equal(executeResponse.status, 202);
  const queuedExecution = (await executeResponse.json()).data.execution;
  assert.equal(queuedExecution.status, "PENDING");
  assert.equal(queuedJobs.has(queuedExecution.id), true);

  const repeatedExecuteResponse = await fetch(`${apiUrl}/api/v1/workflows/${created.id}/execute`, {
    method: "POST", headers: executeHeaders, body: JSON.stringify({ input: { approved: true } }),
  });
  assert.equal(repeatedExecuteResponse.status, 200);
  assert.equal((await repeatedExecuteResponse.json()).data.execution.id, queuedExecution.id);
  assert.equal(executions.length, 1);

  const executionHistoryResponse = await fetch(`${apiUrl}/api/v1/executions`, { headers: { authorization: `Bearer ${aliceToken}` } });
  assert.equal((await executionHistoryResponse.json()).data.pagination.total, 1);

  const bobExecutionResponse = await fetch(`${apiUrl}/api/v1/executions/${queuedExecution.id}`, { headers: { authorization: `Bearer ${bobToken}` } });
  assert.equal(bobExecutionResponse.status, 404);

  const cancelResponse = await fetch(`${apiUrl}/api/v1/executions/${queuedExecution.id}/cancel`, {
    method: "POST", headers: { authorization: `Bearer ${aliceToken}` },
  });
  assert.equal((await cancelResponse.json()).data.execution.status, "CANCELLED");
  assert.equal(queuedJobs.has(queuedExecution.id), false);

  const bobReadResponse = await fetch(`${apiUrl}/api/v1/workflows/${created.id}`, {
    headers: { authorization: `Bearer ${bobToken}` },
  });
  assert.equal(bobReadResponse.status, 404);

  const cycleGraph = {
    nodes: [
      { id: "trigger", type: "trigger.manual", position: { x: 0, y: 0 }, config: {} },
      { id: "ai", type: "ai.generate", position: { x: 1, y: 1 }, config: { prompt: "hello" } },
    ],
    edges: [{ id: "forward", source: "trigger", target: "ai" }, { id: "back", source: "ai", target: "trigger" }],
  };
  const cycleResponse = await fetch(`${apiUrl}/api/v1/workflows/${created.id}/validate`, {
    method: "POST", headers: { authorization: `Bearer ${aliceToken}`, "content-type": "application/json" },
    body: JSON.stringify({ graph: cycleGraph }),
  });
  assert.equal((await cycleResponse.json()).data.errors.some((item) => item.code === "CYCLE_DETECTED"), true);

  const invalidGraphResponse = await fetch(`${apiUrl}/api/v1/workflows`, {
    method: "POST", headers: { authorization: `Bearer ${aliceToken}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "Broken", graph: { nodes: [], edges: [{ id: "bad", source: "missing", target: "also-missing" }] } }),
  });
  assert.equal(invalidGraphResponse.status, 400);
});
