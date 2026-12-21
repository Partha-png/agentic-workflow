import { Router } from "express";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { createRateLimitMiddleware } from "../../middleware/rate-limit.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { AppError } from "../../utils/app-error.js";
import { enqueueWorkflowExecution } from "../../queues/workflow-queue.js";
import { validateWorkflowGraph } from "../../workflow-engine/validator/validate-workflow-graph.js";
import { verifyWebhookSignature } from "./signature.js";

async function enqueueOrFail(workflowQueue, executionId, triggerInput, requestId) {
  try {
    return await enqueueWorkflowExecution(workflowQueue, executionId, triggerInput, requestId);
  } catch {
    throw new AppError(503, "WORKFLOW_QUEUE_UNAVAILABLE", "Workflow could not be queued; retry the request");
  }
}

export function createWebhooksRouter({ prisma, workflowQueue, redisClient }) {
  const router = Router();
  const webhookRateLimit = typeof redisClient?.eval === "function"
    ? createRateLimitMiddleware({
      redisClient,
      bucket: "external-webhook",
      limit: Math.max(1, Number.parseInt(process.env.WEBHOOK_RATE_LIMIT_PER_MINUTE || "120", 10)),
      windowMs: 60_000,
    })
    : (_request, _response, next) => next();

  router.post("/:workflowId/:nodeId/:signature", webhookRateLimit, asyncHandler(async (request, response) => {
    const workflow = await prisma.workflow.findUnique({
      where: { id: request.params.workflowId },
      include: { versions: { orderBy: { versionNumber: "desc" }, take: 1 } },
    });
    const version = workflow?.versions[0];
    if (!workflow || !version || !verifyWebhookSignature(request.params.signature, workflow.userId, workflow.id, request.params.nodeId)) {
      throw new AppError(404, "WEBHOOK_NOT_FOUND", "Webhook endpoint not found");
    }

    const graph = version.graphData;
    const node = graph.nodes?.find((item) => item.id === request.params.nodeId && item.type === "trigger.webhook");
    if (!node) throw new AppError(404, "WEBHOOK_NOT_FOUND", "Webhook endpoint not found");
    const validation = validateWorkflowGraph(graph);
    if (!validation.isValid) throw new AppError(409, "INVALID_WORKFLOW", "The saved workflow graph is not executable");

    const triggerInput = request.body ?? null;
    const externalId = request.get("Idempotency-Key")?.trim();
    if (externalId && externalId.length > 512) {
      throw new AppError(400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be 512 characters or fewer");
    }
    const idempotencyKey = externalId
      ? `wh_${createHash("sha256").update(`${workflow.id}:${node.id}:${externalId}`).digest("hex")}`
      : null;

    if (idempotencyKey) {
      const existing = await prisma.workflowExecution.findFirst({
        where: { userId: workflow.userId, idempotencyKey },
        include: { nodeExecutions: true },
      });
      if (existing) {
        if (existing.workflowId !== workflow.id || existing.workflowVersionId !== version.id || JSON.stringify(existing.triggerInput) !== JSON.stringify(triggerInput)) {
          throw new AppError(409, "IDEMPOTENCY_KEY_REUSED", "This webhook event key was already used for a different request");
        }
        if (existing.status === "PENDING") await enqueueOrFail(workflowQueue, existing.id, existing.triggerInput, request.requestId);
        response.status(200).json({ success: true, data: { execution: existing }, message: "Existing webhook execution returned" });
        return;
      }
    }

    let execution;
    try {
      execution = await prisma.workflowExecution.create({
        data: {
          workflowId: workflow.id,
          workflowVersionId: version.id,
          userId: workflow.userId,
          idempotencyKey,
          triggerInput: triggerInput === null ? Prisma.JsonNull : triggerInput,
          status: "PENDING",
          nodeExecutions: {
            create: graph.nodes.map((graphNode) => ({ nodeId: graphNode.id, nodeType: graphNode.type, status: "PENDING" })),
          },
        },
      });
    } catch (error) {
      if (idempotencyKey && error.code === "P2002") {
        const existing = await prisma.workflowExecution.findFirst({ where: { userId: workflow.userId, idempotencyKey } });
        if (existing) {
          if (existing.workflowId !== workflow.id || existing.workflowVersionId !== version.id || JSON.stringify(existing.triggerInput) !== JSON.stringify(triggerInput)) {
            throw new AppError(409, "IDEMPOTENCY_KEY_REUSED", "This webhook event key was already used for a different request");
          }
          if (existing.status === "PENDING") await enqueueOrFail(workflowQueue, existing.id, existing.triggerInput, request.requestId);
          response.status(200).json({ success: true, data: { execution: existing }, message: "Existing webhook execution returned" });
          return;
        }
      }
      throw error;
    }

    await enqueueOrFail(workflowQueue, execution.id, triggerInput, request.requestId);
    const queuedExecution = await prisma.workflowExecution.findUnique({
      where: { id: execution.id },
      include: { nodeExecutions: true },
    });
    response.status(202).json({
      success: true,
      data: { execution: queuedExecution, queueJobId: execution.id },
      message: "Webhook workflow execution queued",
    });
  }));

  return router;
}
