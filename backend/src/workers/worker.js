import "../config/load-env.js";
import { PrismaClient } from "@prisma/client";
import { Worker } from "bullmq";
import { processWorkflowExecution } from "../modules/executions/execution-service.js";
import { createWorkflowQueue, enqueueWorkflowExecution, redisConnectionOptions, WORKFLOW_QUEUE_NAME } from "../queues/workflow-queue.js";
import { logger } from "../utils/logger.js";

const prisma = new PrismaClient();
const connection = redisConnectionOptions(process.env.REDIS_URL);
const workflowQueue = createWorkflowQueue(process.env.REDIS_URL);
function boundedConcurrency(name, fallback, maximum) {
  const configured = Number.parseInt(process.env[name] || String(fallback), 10);
  return Number.isInteger(configured) ? Math.min(maximum, Math.max(1, configured)) : fallback;
}
const workerConcurrency = boundedConcurrency("WORKER_CONCURRENCY", 4, 64);
const nodeConcurrency = boundedConcurrency("NODE_CONCURRENCY", 4, 32);

await prisma.$connect();
await workflowQueue.waitUntilReady();

const worker = new Worker(WORKFLOW_QUEUE_NAME, async (job) => {
  const executionId = job.data?.executionId;
  if (!executionId) throw new Error("Queue job is missing an execution ID");
  return processWorkflowExecution({
    prisma,
    executionId,
    triggerInput: job.data.triggerInput,
    requestId: job.data.requestId || executionId,
    retryCount: Math.max(0, job.attemptsMade),
    nodeConcurrency,
  });
}, { connection, concurrency: workerConcurrency });

worker.on("failed", async (job, error) => {
  if (!job) return;
  logger.error("workflow.job_failed", {
    requestId: job.data.requestId || job.data.executionId,
    executionId: job.data.executionId,
    jobId: job.id,
    attempt: job.attemptsMade,
    errorName: error.name,
    errorMessage: error.message,
  });
  if (job.attemptsMade < (job.opts.attempts || 1)) return;
  try {
    const result = await prisma.workflowExecution.updateMany({
      where: { id: job.data.executionId, status: { in: ["PENDING", "RUNNING"] } },
      data: { status: "FAILED", completedAt: new Date(), errorMessage: error.message },
    });
    if (result.count > 0) {
      await prisma.executionLog.create({
        data: { executionId: job.data.executionId, level: "error", message: `Execution stopped after ${job.attemptsMade} queue attempts: ${error.message}` },
      });
    }
  } catch (persistError) {
    logger.error("workflow.failure_persist_failed", {
      requestId: job.data.requestId || job.data.executionId,
      executionId: job.data.executionId,
      errorMessage: persistError.message,
    });
  }
});

worker.on("active", (job) => logger.info("workflow.job_started", {
  requestId: job.data.requestId || job.data.executionId,
  executionId: job.data.executionId,
  jobId: job.id,
  attempt: job.attemptsMade + 1,
}));
worker.on("completed", (job) => logger.info("workflow.job_completed", {
  requestId: job.data.requestId || job.data.executionId,
  executionId: job.data.executionId,
  jobId: job.id,
}));
worker.on("error", (error) => logger.error("workflow.worker_error", { errorName: error.name, errorMessage: error.message }));
await worker.waitUntilReady();
logger.info("workflow.worker_ready", { workerConcurrency, nodeConcurrency });

let reconciling = false;
async function recoverPendingExecutions() {
  if (reconciling) return;
  reconciling = true;
  try {
    const pending = await prisma.workflowExecution.findMany({
      where: { status: "PENDING" },
      select: { id: true, triggerInput: true },
      orderBy: { createdAt: "asc" },
      take: 100,
    });
    for (const execution of pending) {
      await enqueueWorkflowExecution(workflowQueue, execution.id, execution.triggerInput);
    }
  } catch (error) {
    console.error("Pending execution recovery failed:", error.message);
  } finally {
    reconciling = false;
  }
}

await recoverPendingExecutions();
const recoveryTimer = setInterval(recoverPendingExecutions, 15000);
let shuttingDown = false;
async function shutDown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(recoveryTimer);
  await Promise.allSettled([worker.close(), workflowQueue.close(), prisma.$disconnect()]);
  process.exit(0);
}

process.on("SIGTERM", shutDown);
process.on("SIGINT", shutDown);
