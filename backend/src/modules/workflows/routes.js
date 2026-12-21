import { Router } from "express";
import { Prisma } from "@prisma/client";
import { requireAuthentication } from "../../middleware/require-authentication.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { AppError } from "../../utils/app-error.js";
import { enqueueWorkflowExecution } from "../../queues/workflow-queue.js";
import { createWorkflowSchema, updateWorkflowSchema, workflowGraphSchema } from "./schemas.js";
import { validateWorkflowGraph } from "../../workflow-engine/validator/validate-workflow-graph.js";
import { createRateLimitMiddleware } from "../../middleware/rate-limit.js";
import { createWebhookSignature } from "../webhooks/signature.js";

function currentVersionInclude() {
  return {
    versions: {
      orderBy: { versionNumber: "desc" },
      take: 1,
    },
  };
}

async function enqueueOrFail(workflowQueue, executionId, triggerInput, requestId) {
  try {
    return await enqueueWorkflowExecution(workflowQueue, executionId, triggerInput, requestId);
  } catch {
    throw new AppError(503, "WORKFLOW_QUEUE_UNAVAILABLE", "Workflow could not be queued; retry the request");
  }
}

export function createWorkflowsRouter({ prisma, accessTokenSecret, workflowQueue, redisClient }) {
  const router = Router();
  router.use(requireAuthentication({ prisma, accessTokenSecret }));
  //ratelimiter middleware
  const executeRateLimit = typeof redisClient?.eval === "function" ? createRateLimitMiddleware({
    redisClient,
    bucket: "workflow-execute",
    limit: Math.max(1, Number.parseInt(process.env.WORKFLOW_EXECUTE_RATE_LIMIT_PER_MINUTE || "30", 10)),
    windowMs: 60_000,
    identity: (request) => request.user?.id || request.ip || "unknown",
  }) : (_request, _response, next) => next();

  router.post("/", asyncHandler(async (request, response) => {
    const input = createWorkflowSchema.parse(request.body);
    const workflow = await prisma.workflow.create({
      data: {
        userId: request.user.id,
        name: input.name,
        description: input.description,
        versions: { create: { versionNumber: 1, graphData: input.graph } },
      },
      include: currentVersionInclude(),
    });
    response.status(201).json({ success: true, data: { workflow }, message: "Workflow created" });
  }));

  router.get("/", asyncHandler(async (request, response) => {
    const workflows = await prisma.workflow.findMany({
      where: { userId: request.user.id },
      orderBy: { updatedAt: "desc" },
      include: currentVersionInclude(),
    });
    response.json({ success: true, data: { workflows } });
  }));

  router.get("/:id", asyncHandler(async (request, response) => {
    const workflow = await prisma.workflow.findFirst({
      where: { id: request.params.id, userId: request.user.id },
      include: currentVersionInclude(),
    });
    if (!workflow) {
      throw new AppError(404, "WORKFLOW_NOT_FOUND", "Workflow not found");
    }
    response.json({ success: true, data: { workflow } });
  }));

  router.post("/:id/validate", asyncHandler(async (request, response) => {
    const workflow = await prisma.workflow.findFirst({
      where: { id: request.params.id, userId: request.user.id },
      include: currentVersionInclude(),
    });
    if (!workflow) throw new AppError(404, "WORKFLOW_NOT_FOUND", "Workflow not found");

    const graph = request.body.graph || workflow.versions[0]?.graphData || { nodes: [], edges: [] };
    const validation = validateWorkflowGraph(graph);
    response.json({ success: true, data: validation });
  }));

  router.get("/:id/webhooks", asyncHandler(async (request, response) => {
    const workflow = await prisma.workflow.findFirst({
      where: { id: request.params.id, userId: request.user.id },
      include: currentVersionInclude(),
    });
    if (!workflow) throw new AppError(404, "WORKFLOW_NOT_FOUND", "Workflow not found");
    const version = workflow.versions[0];
    const baseUrl = (process.env.WEBHOOK_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
    const webhooks = (version?.graphData?.nodes || [])
      .filter((node) => node.type === "trigger.webhook")
      .map((node) => ({
        nodeId: node.id,
        label: node.label || "Webhook trigger",
        url: `${baseUrl}/api/v1/webhooks/${workflow.id}/${node.id}/${createWebhookSignature(workflow.userId, workflow.id, node.id)}`,
      }));
    response.json({ success: true, data: { webhooks } });
  }));

  router.post("/:id/execute", executeRateLimit, asyncHandler(async (request, response) => {
    const workflow = await prisma.workflow.findFirst({
      where: { id: request.params.id, userId: request.user.id },
      include: currentVersionInclude(),
    });
    if (!workflow) throw new AppError(404, "WORKFLOW_NOT_FOUND", "Workflow not found");

    const version = workflow.versions[0];
    if (!version) throw new AppError(400, "WORKFLOW_VERSION_MISSING", "Workflow has no saved graph version");
    const validation = validateWorkflowGraph(version.graphData);
    if (!validation.isValid) {
      throw new AppError(400, "INVALID_WORKFLOW", "Fix workflow validation errors before execution");
    }

    const triggerInput = request.body?.input ?? null;
    const rawIdempotencyKey = request.get("Idempotency-Key");
    const idempotencyKey = rawIdempotencyKey?.trim() || null;
    if (idempotencyKey && idempotencyKey.length > 128) {
      throw new AppError(400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be 128 characters or fewer");
    }

    if (idempotencyKey) {
      const existing = await prisma.workflowExecution.findFirst({
        where: { userId: request.user.id, idempotencyKey },
        include: { nodeExecutions: true },
      });
      if (existing) {
        if (existing.workflowId !== workflow.id || existing.workflowVersionId !== version.id || JSON.stringify(existing.triggerInput) !== JSON.stringify(triggerInput)) {
          throw new AppError(409, "IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different request");
        }
        if (existing.status === "PENDING") await enqueueOrFail(workflowQueue, existing.id, existing.triggerInput, request.requestId);
        response.status(200).json({ success: true, data: { execution: existing }, message: "Existing execution returned" });
        return;
      }
    }

    const hasAiNode = version.graphData.nodes.some((node) => node.type.startsWith("ai."));
    if (hasAiNode) {
      const providerCredential = await prisma.integrationCredential.findFirst({
        where: { userId: request.user.id, provider: "huggingface" },
        select: { id: true },
      });
      if (!providerCredential) {
        throw new AppError(400, "AI_PROVIDER_KEY_REQUIRED", "Save your Hugging Face API token in AI provider settings before running AI nodes");
      }
    }

    let execution;
    try {
      execution = await prisma.workflowExecution.create({
        data: {
          workflowId: workflow.id,
          workflowVersionId: version.id,
          userId: request.user.id,
          idempotencyKey,
          triggerInput: triggerInput === null ? Prisma.JsonNull : triggerInput,
          status: "PENDING",
          nodeExecutions: {
            create: version.graphData.nodes.map((node) => ({
              nodeId: node.id,
              nodeType: node.type,
              status: "PENDING",
            })),
          },
        },
      });
    } catch (error) {
      if (idempotencyKey && error.code === "P2002") {
        const existing = await prisma.workflowExecution.findFirst({ where: { userId: request.user.id, idempotencyKey } });
        if (existing) {
          if (existing.workflowId !== workflow.id || existing.workflowVersionId !== version.id || JSON.stringify(existing.triggerInput) !== JSON.stringify(triggerInput)) {
            throw new AppError(409, "IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different request");
          }
          await enqueueOrFail(workflowQueue, existing.id, existing.triggerInput, request.requestId);
          response.status(200).json({ success: true, data: { execution: existing }, message: "Existing execution returned" });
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
      message: "Workflow execution queued",
    });
  }));

  router.post("/:id/versions", asyncHandler(async (request, response) => {
    const graph = workflowGraphSchema.parse(request.body.graph);
    const result = await prisma.$transaction(async (transaction) => {
      const workflow = await transaction.workflow.findFirst({
        where: { id: request.params.id, userId: request.user.id },
      });
      if (!workflow) return null;

      const latestVersion = await transaction.workflowVersion.findFirst({
        where: { workflowId: workflow.id },
        orderBy: { versionNumber: "desc" },
        select: { versionNumber: true },
      });
      await transaction.workflowVersion.create({
        data: {
          workflowId: workflow.id,
          versionNumber: (latestVersion?.versionNumber || 0) + 1,
          graphData: graph,
        },
      });
      return transaction.workflow.findFirst({
        where: { id: workflow.id, userId: request.user.id },
        include: currentVersionInclude(),
      });
    });

    if (!result) throw new AppError(404, "WORKFLOW_NOT_FOUND", "Workflow not found");
    response.status(201).json({ success: true, data: { workflow: result }, message: "Workflow version saved" });
  }));

  router.put("/:id", asyncHandler(async (request, response) => {
    const input = updateWorkflowSchema.parse(request.body);
    const result = await prisma.$transaction(async (transaction) => {
      const existing = await transaction.workflow.findFirst({
        where: { id: request.params.id, userId: request.user.id },
      });
      if (!existing) return null;

      if (input.graph) {
        const latestVersion = await transaction.workflowVersion.findFirst({
          where: { workflowId: existing.id },
          orderBy: { versionNumber: "desc" },
          select: { versionNumber: true },
        });
        await transaction.workflowVersion.create({
          data: {
            workflowId: existing.id,
            versionNumber: (latestVersion?.versionNumber || 0) + 1,
            graphData: input.graph,
          },
        });
      }

      await transaction.workflow.update({
        where: { id: existing.id },
        data: { name: input.name, description: input.description },
      });

      return transaction.workflow.findFirst({
        where: { id: existing.id, userId: request.user.id },
        include: currentVersionInclude(),
      });
    });

    if (!result) {
      throw new AppError(404, "WORKFLOW_NOT_FOUND", "Workflow not found");
    }
    response.json({ success: true, data: { workflow: result }, message: "Workflow saved" });
  }));

  router.delete("/:id", asyncHandler(async (request, response) => {
    const result = await prisma.workflow.deleteMany({
      where: { id: request.params.id, userId: request.user.id },
    });
    if (result.count === 0) {
      throw new AppError(404, "WORKFLOW_NOT_FOUND", "Workflow not found");
    }
    response.json({ success: true, data: {}, message: "Workflow deleted" });
  }));

  return router;
}
