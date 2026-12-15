import "dotenv/config";
import { Queue } from "bullmq";
import { redisConnectionOptions, WORKFLOW_QUEUE_NAME } from "../queues/workflow-queue.js";

const queue = new Queue(WORKFLOW_QUEUE_NAME, {
  connection: redisConnectionOptions(process.env.REDIS_URL),
});

try {
  await queue.waitUntilReady();
  await queue.client.then((client) => client.ping());
} catch {
  process.exitCode = 1;
} finally {
  await queue.close();
}
