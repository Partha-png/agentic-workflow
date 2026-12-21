import { Router } from "express";
import { requireAuthentication } from "../../middleware/require-authentication.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { AppError } from "../../utils/app-error.js";
import { enqueueWorkflowExecution } from "../../queues/workflow-queue.js";

export function createExecutionsRouter({ prisma, accessTokenSecret, workflowQueue }) {
  const router = Router();
  router.use(requireAuthentication({ prisma, accessTokenSecret }));

  router.get("/", asyncHandler(async (request, response) => {
    const requestedPage = Number.parseInt(request.query.page, 10);
    const requestedLimit = Number.parseInt(request.query.limit, 10);
    const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const limit = Number.isInteger(requestedLimit) ? Math.min(100, Math.max(1, requestedLimit)) : 20;
    const where = { userId: request.user.id };
    const [executions, total] = await Promise.all([
      prisma.workflowExecution.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        include: { workflow: { select: { id: true, name: true } } },
      }),
      prisma.workflowExecution.count({ where }),
    ]);
    response.json({ success: true, data: { executions, pagination: { page, limit, total } } });
  }));

  router.get("/:id/logs", asyncHandler(async (request, response) => {
    const execution = await prisma.workflowExecution.findFirst({
      where: { id: request.params.id, userId: request.user.id },
      select: { id: true },
    });
    if (!execution) throw new AppError(404, "EXECUTION_NOT_FOUND", "Execution not found");
    const logs = await prisma.executionLog.findMany({
      where: { executionId: execution.id },
      orderBy: { createdAt: "asc" },
    });
    response.json({ success: true, data: { logs } });
  }));

  router.get("/:id", asyncHandler(async (request, response) => {
    const execution = await prisma.workflowExecution.findFirst({
      where: { id: request.params.id, userId: request.user.id },
      include: {
        workflow: { select: { id: true, name: true } },
        nodeExecutions: { orderBy: { startedAt: "asc" } },
        logs: { orderBy: { createdAt: "asc" } },
        usageRecords: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!execution) throw new AppError(404, "EXECUTION_NOT_FOUND", "Execution not found");
    response.setHeader("Cache-Control", "no-store");
    response.json({ success: true, data: { execution } });
  }));

  router.post("/:id/cancel", asyncHandler(async (request, response) => {
    const execution = await prisma.workflowExecution.findFirst({
      where: { id: request.params.id, userId: request.user.id },
    });
    if (!execution) throw new AppError(404, "EXECUTION_NOT_FOUND", "Execution not found");

    if (execution.status === "PENDING") {
      const pendingUpdate = await prisma.workflowExecution.updateMany({
        where: { id: execution.id, userId: request.user.id, status: "PENDING" },
        data: { status: "CANCELLED", completedAt: new Date() },
      });
      if (pendingUpdate.count > 0) {
        await prisma.nodeExecution.updateMany({
          where: { executionId: execution.id, status: "PENDING" },
          data: { status: "SKIPPED", completedAt: new Date() },
        });
        const job = await workflowQueue?.getJob(execution.id);
        await job?.remove();
      } else {
        await prisma.workflowExecution.updateMany({
          where: { id: execution.id, userId: request.user.id, status: "RUNNING" },
          data: { cancelRequestedAt: new Date() },
        });
      }
    } else if (execution.status === "RUNNING") {
      await prisma.workflowExecution.updateMany({
        where: { id: execution.id, userId: request.user.id, status: "RUNNING" },
        data: { cancelRequestedAt: new Date() },
      });
    }

    const updated = await prisma.workflowExecution.findUnique({ where: { id: execution.id } });
    response.json({ success: true, data: { execution: updated } });
  }));

  return router;
}
