import "./config/load-env.js";
import { createApp, createDependencies } from "./app.js";
import { createWorkflowQueue } from "./queues/workflow-queue.js";
import { logger } from "./utils/logger.js";

const port = Number(process.env.PORT || 3000);
const { prisma, redisClient } = await createDependencies();
const aiEngineUrl = process.env.AI_ENGINE_URL || "http://localhost:8000";
const accessTokenSecret = process.env.JWT_ACCESS_SECRET;

if (!accessTokenSecret || accessTokenSecret.length < 32) {
  throw new Error("JWT_ACCESS_SECRET must be set to at least 32 characters");
}

await prisma.$connect();
await redisClient.connect();
const workflowQueue = createWorkflowQueue(process.env.REDIS_URL);
await workflowQueue.waitUntilReady();

const server = createApp({ prisma, redisClient, aiEngineUrl, accessTokenSecret, workflowQueue }).listen(port, () => {
  logger.info("backend.started", { port });
});

async function shutDown() {
  server.close();
  await Promise.allSettled([prisma.$disconnect(), redisClient.close(), workflowQueue.close()]);
  process.exit(0);
}

process.on("SIGTERM", shutDown);
process.on("SIGINT", shutDown);
