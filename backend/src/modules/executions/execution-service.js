import { Prisma } from "@prisma/client";
import { runWorkflow } from "../../workflow-engine/scheduler/run-workflow.js";
import { validateWorkflowGraph } from "../../workflow-engine/validator/validate-workflow-graph.js";
import { executeHttpRequest } from "../../workflow-engine/executor/http-request.js";
import { decryptCredential } from "../integrations/credential-crypto.js";

export async function processWorkflowExecution({ prisma, executionId, triggerInput, requestId, retryCount = 0, nodeConcurrency = 4 }) {
  const execution = await prisma.workflowExecution.findUnique({
    where: { id: executionId },
    include: { workflowVersion: true, nodeExecutions: true },
  });
  if (!execution || ["COMPLETED", "FAILED", "CANCELLED"].includes(execution.status)) return execution;

  const graph = execution.workflowVersion.graphData;
  const validation = validateWorkflowGraph(graph);
  if (!validation.isValid) throw new Error("Workflow graph validation failed");

  const persistedInput = triggerInput === undefined ? execution.triggerInput : triggerInput;
  const completedNodeOutputs = Object.fromEntries(execution.nodeExecutions
    .filter((nodeExecution) => nodeExecution.status === "COMPLETED")
    .map((nodeExecution) => [nodeExecution.nodeId, nodeExecution.outputData]));

  let aiProviderKeyLoaded = false;
  let aiProviderKey;
  async function getAiProviderKey() {
    if (!aiProviderKeyLoaded) {
      const credential = await prisma.integrationCredential.findFirst({
        where: { userId: execution.userId, provider: "huggingface" },
        select: { encryptedHeaders: true },
      });
      aiProviderKey = credential ? decryptCredential(credential.encryptedHeaders).apiKey : null;
      aiProviderKeyLoaded = true;
    }
    if (!aiProviderKey) {
      throw new Error("Save your Hugging Face API token in AI provider settings before running AI nodes");
    }
    return aiProviderKey;
  }

  if (execution.status === "PENDING") {
    const claimed = await prisma.workflowExecution.updateMany({
      where: { id: executionId, status: "PENDING" },
      data: { status: "RUNNING", startedAt: new Date(), errorMessage: null },
    });
    if (claimed.count === 0) {
      return prisma.workflowExecution.findUnique({ where: { id: executionId } });
    }
  } else if (!execution.startedAt) {
    await prisma.workflowExecution.updateMany({
      where: { id: executionId, status: "RUNNING", startedAt: null },
      data: { startedAt: new Date(), errorMessage: null },
    });
  }
  await prisma.nodeExecution.updateMany({
    where: { executionId, status: { in: ["RUNNING", "FAILED", "SKIPPED"] } },
    data: {
      status: "PENDING",
      startedAt: null,
      completedAt: null,
      errorMessage: null,
      inputData: Prisma.DbNull,
      outputData: Prisma.DbNull,
    },
  });

  const result = await runWorkflow({
    graph,
    workflowId: execution.workflowId,
    executionId,
    requestId: requestId || executionId,
    userId: execution.userId,
    triggerInput: persistedInput,
    concurrency: nodeConcurrency,
    completedNodeOutputs,
    shouldCancel: async () => {
      const current = await prisma.workflowExecution.findUnique({
        where: { id: executionId },
        select: { cancelRequestedAt: true, status: true },
      });
      return !current || current.status === "CANCELLED" || Boolean(current.cancelRequestedAt);
    },
    hooks: {
      onNodeStarted: (node, input) => prisma.nodeExecution.update({
        where: { executionId_nodeId: { executionId, nodeId: node.id } },
        data: {
          status: "RUNNING",
          inputData: input ?? Prisma.JsonNull,
          startedAt: new Date(),
          retryCount,
        },
      }),
      onNodeCompleted: (node, input, output) => prisma.nodeExecution.update({
        where: { executionId_nodeId: { executionId, nodeId: node.id } },
        data: {
          status: "COMPLETED",
          inputData: input ?? Prisma.JsonNull,
          outputData: output ?? Prisma.JsonNull,
          completedAt: new Date(),
          errorMessage: null,
        },
      }),
      onNodeFailed: (node, input, error) => prisma.nodeExecution.update({
        where: { executionId_nodeId: { executionId, nodeId: node.id } },
        data: {
          status: "FAILED",
          inputData: input ?? Prisma.JsonNull,
          errorMessage: error.message,
          completedAt: new Date(),
        },
      }),
      onNodeSkipped: (nodeId) => prisma.nodeExecution.update({
        where: { executionId_nodeId: { executionId, nodeId } },
        data: { status: "SKIPPED", completedAt: new Date() },
      }),
      onLog: (nodeId, level, message) => prisma.executionLog.create({
        data: { executionId, nodeId, level, message },
      }),
      getAiProviderKey,
      onUsage: (nodeId, usage) => prisma.usageRecord.upsert({
        where: {
          executionId_nodeId_attemptNumber: {
            executionId,
            nodeId,
            attemptNumber: retryCount,
          },
        },
        create: {
          userId: execution.userId,
          executionId,
          nodeId,
          attemptNumber: retryCount,
          model: usage.model,
          promptVersion: usage.prompt_version,
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
          estimatedCost: usage.estimated_cost == null ? null : new Prisma.Decimal(String(usage.estimated_cost)),
          latencyMs: usage.latency_ms,
        },
        update: {
          model: usage.model,
          promptVersion: usage.prompt_version,
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
          estimatedCost: usage.estimated_cost == null ? null : new Prisma.Decimal(String(usage.estimated_cost)),
          latencyMs: usage.latency_ms,
        },
      }),
      executeIntegration: async (node, input, context, executorHooks) => {
        let credentialHeaders = {};
        if (node.config.credentialId) {
          const credential = await prisma.integrationCredential.findFirst({
            where: { id: node.config.credentialId, userId: execution.userId, provider: null },
            select: { encryptedHeaders: true },
          });
          if (!credential) throw new Error("HTTP integration credential was not found for this user");
          const decoded = decryptCredential(credential.encryptedHeaders);
          credentialHeaders = decoded.headers || {};
        }
        return executeHttpRequest(node, input, context, { ...executorHooks, credentialHeaders });
      },
    },
  });

  if (result.status === "FAILED") {
    await prisma.executionLog.create({
      data: { executionId, level: "error", message: result.errorMessage || "Workflow execution failed" },
    });
    throw new Error(result.errorMessage || "Workflow execution failed");
  }

  if (result.status === "COMPLETED") {
    const completed = await prisma.workflowExecution.updateMany({
      where: { id: executionId, status: "RUNNING", cancelRequestedAt: null },
      data: { status: "COMPLETED", completedAt: new Date(), errorMessage: null },
    });
    if (completed.count === 0) {
      const current = await prisma.workflowExecution.findUnique({
        where: { id: executionId },
        select: { status: true, cancelRequestedAt: true },
      });
      if (current?.status === "RUNNING" && current.cancelRequestedAt) {
        await prisma.workflowExecution.updateMany({
          where: { id: executionId, status: "RUNNING", cancelRequestedAt: { not: null } },
          data: { status: "CANCELLED", completedAt: new Date() },
        });
      }
    }
  } else {
    await prisma.workflowExecution.updateMany({
      where: { id: executionId, status: "RUNNING" },
      data: { status: "CANCELLED", completedAt: new Date(), errorMessage: null },
    });
  }

  const updated = await prisma.workflowExecution.findUnique({
    where: { id: executionId },
    include: { nodeExecutions: true, logs: { orderBy: { createdAt: "asc" } } },
  });
  return { ...updated, result };
}
