import express from "express";
import { createClient } from "redis";
import { PrismaClient } from "@prisma/client";
import cookieParser from "cookie-parser";
import { createAuthRouter } from "./modules/auth/routes.js";
import { createUsersRouter } from "./modules/users/routes.js";
import { createWorkflowsRouter } from "./modules/workflows/routes.js";
import { createExecutionsRouter } from "./modules/executions/routes.js";
import { createIntegrationsRouter } from "./modules/integrations/routes.js";
import { createUsageRouter } from "./modules/usage/routes.js";
import { createWebhooksRouter } from "./modules/webhooks/routes.js";
import { errorHandler } from "./middleware/error-handler.js";
import { requestLogger } from "./middleware/request-logger.js";

export function createApp({ prisma, redisClient, aiEngineUrl, accessTokenSecret, workflowQueue }) {
  const app = express();
  app.disable("x-powered-by");
  const trustProxyHops = Number.parseInt(process.env.TRUST_PROXY_HOPS || "0", 10);
  if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) app.set("trust proxy", trustProxyHops);
  app.use(requestLogger);
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.use("/api/v1/auth", createAuthRouter({
    prisma,
    accessTokenSecret,
    redisClient,
    isProduction: process.env.NODE_ENV === "production",
  }));
  app.use("/api/v1/users", createUsersRouter({ prisma, accessTokenSecret }));
  app.use("/api/v1/workflows", createWorkflowsRouter({ prisma, accessTokenSecret, workflowQueue, redisClient }));
  app.use("/api/v1/executions", createExecutionsRouter({ prisma, accessTokenSecret, workflowQueue }));
  app.use("/api/v1/integrations", createIntegrationsRouter({ prisma, accessTokenSecret, redisClient }));
  app.use("/api/v1/usage", createUsageRouter({ prisma, accessTokenSecret }));
  app.use("/api/v1/webhooks", createWebhooksRouter({ prisma, workflowQueue, redisClient }));

  app.get("/health", (request, response) => {
    response.json({ success: true, data: { status: "ok" } });
  });

  app.get("/ready", async (request, response) => {
    const checks = { postgres: "unknown", redis: "unknown", aiEngine: "unknown" };

    try {
      await prisma.$queryRaw`SELECT 1`;
      checks.postgres = "ok";

      const redisStatus = await redisClient.ping();
      checks.redis = redisStatus === "PONG" ? "ok" : "error";

      const aiResponse = await fetch(`${aiEngineUrl}/health`, {
        signal: AbortSignal.timeout(3000),
      });
      checks.aiEngine = aiResponse.ok ? "ok" : "error";

      const isReady = Object.values(checks).every((status) => status === "ok");
      response.status(isReady ? 200 : 503).json({
        success: isReady,
        data: { status: isReady ? "ready" : "not_ready", checks },
      });
    } catch (error) {
      console.error("Readiness check failed:", error.message);
      response.status(503).json({
        success: false,
        data: { status: "not_ready", checks },
      });
    }
  });

  app.use(errorHandler);
  return app;
}

export async function createDependencies() {
  const prisma = new PrismaClient();
  const redisClient = createClient({ url: process.env.REDIS_URL });
  redisClient.on("error", (error) => {
    console.error("Redis client error", error.message);
  });

  return { prisma, redisClient };
}
