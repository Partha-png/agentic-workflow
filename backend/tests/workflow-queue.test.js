import assert from "node:assert/strict";
import { test } from "node:test";
import { enqueueWorkflowExecution, redisConnectionOptions, WORKFLOW_QUEUE_NAME } from "../src/queues/workflow-queue.js";

test("Redis URL is converted to BullMQ connection options", () => {
  assert.deepEqual(redisConnectionOptions("redis://worker:secret@redis.local:6380/2"), {
    host: "redis.local",
    port: 6380,
    maxRetriesPerRequest: null,
    db: 2,
    username: "worker",
    password: "secret",
  });
  assert.equal(redisConnectionOptions("rediss://redis.local").tls instanceof Object, true);
});

test("workflow jobs use the execution ID as a deduplication key", async () => {
  const queue = {
    add: async (...args) => args,
  };
  const job = await enqueueWorkflowExecution(queue, "execution-123", { value: 4 });
  assert.equal(WORKFLOW_QUEUE_NAME, "workflow-executions");
  assert.deepEqual(job, ["execute-workflow", { executionId: "execution-123", triggerInput: { value: 4 } }, { jobId: "execution-123" }]);
});
