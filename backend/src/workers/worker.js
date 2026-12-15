import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { Worker } from "bullmq";
import { processWorkflowExecution } from "../modules/executions/execution-service.js";
import { createWorkflowQueue, enqueueWorkflowExecution, redisConnectionOptions, WORKFLOW_QUEUE_NAME } from "../queues/workflow-queue.js";

const prisma = new PrismaClient();
const connection = redisConnectionOptions(process.env.REDIS_URL);
const workflowQueue = createWorkflowQueue(process.env.REDIS_URL);
const workerConcurrency = Math.max(1, Number.parseInt(process.env.WORKER_CONCURRENCY || "4", 10));
const nodeConcurrency = Math.max(1, Number.parseInt(process.env.NODE_CONCURRENCY || "4", 10));

await prisma.$connect();
await workflowQueue.waitUntilReady();

const worker = new Worker(WORKFLOW_QUEUE_NAME, async (job) => {
  const executionId = job.data?.executionId;
  if (!executionId) throw new Error("Queue job is missing an execution ID");
  return processWorkflowExecution({
    prisma,
    executionId,
    triggerInput: job.data.triggerInput,
    retryCount: Math.max(0, job.attemptsMade),
    nodeConcurrency,
  });
}, { connection, concurrency: workerConcurrency });

worker.on("failed", async (job, error) => {
  if (!job) return;
  console.error(`Workflow job ${job.id} failed on attempt ${job.attemptsMade}:`, error.message);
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
    console.error("Could not persist final workflow failure:", persistError.message);
  }
});

worker.on("error", (error) => console.error("Workflow worker error:", error.message));
await worker.waitUntilReady();
console.log(`Workflow worker ready (job concurrency ${workerConcurrency}, node concurrency ${nodeConcurrency})`);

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
