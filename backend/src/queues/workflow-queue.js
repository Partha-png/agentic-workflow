import { Queue } from "bullmq";

export const WORKFLOW_QUEUE_NAME = "workflow-executions";

export function redisConnectionOptions(redisUrl = process.env.REDIS_URL || "redis://localhost:6379") {
  const url = new URL(redisUrl);
  const database = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0;
  const connection = {
    host: url.hostname,
    port: Number(url.port || (url.protocol === "rediss:" ? 6380 : 6379)),
    maxRetriesPerRequest: null,
    db: Number.isFinite(database) ? database : 0,
  };
  if (url.username) connection.username = decodeURIComponent(url.username);
  if (url.password) connection.password = decodeURIComponent(url.password);
  if (url.protocol === "rediss:") connection.tls = {};
  return connection;
}

export function createWorkflowQueue(redisUrl) {
  return new Queue(WORKFLOW_QUEUE_NAME, {
    connection: redisConnectionOptions(redisUrl),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: { age: 86400, count: 10000 },
      removeOnFail: { age: 604800, count: 10000 },
    },
  });
}

export function enqueueWorkflowExecution(queue, executionId, triggerInput, requestId) {
  if (!queue) throw new Error("Workflow queue is unavailable");
  const data = { executionId, triggerInput };
  if (requestId) data.requestId = requestId;
  return queue.add("execute-workflow", data, { jobId: executionId });
}
