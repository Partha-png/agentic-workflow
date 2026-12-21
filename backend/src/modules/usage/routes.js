import { Router } from "express";
import { requireAuthentication } from "../../middleware/require-authentication.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { AppError } from "../../utils/app-error.js";

function decimalString(value) {
  return value == null ? null : value.toString();
}

export function createUsageRouter({ prisma, accessTokenSecret }) {
  const router = Router();
  router.use(requireAuthentication({ prisma, accessTokenSecret }));

  router.get("/summary", asyncHandler(async (request, response) => {
    const rawDays = request.query.days;
    const days = rawDays === undefined ? 30 : Number.parseInt(rawDays, 10);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      throw new AppError(400, "INVALID_USAGE_RANGE", "days must be an integer between 1 and 365");
    }
    const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const where = { userId: request.user.id, createdAt: { gte: from } };
    const [requestCount, totals, models] = await Promise.all([
      prisma.usageRecord.count({ where }),
      prisma.usageRecord.aggregate({
        where,
        _sum: { inputTokens: true, outputTokens: true, estimatedCost: true },
        _avg: { latencyMs: true },
      }),
      prisma.usageRecord.groupBy({
        by: ["model"],
        where,
        _count: { _all: true },
        _sum: { inputTokens: true, outputTokens: true, estimatedCost: true },
        orderBy: { model: "asc" },
      }),
    ]);

    response.json({
      success: true,
      data: {
        from: from.toISOString(),
        days,
        requestCount,
        inputTokens: totals._sum.inputTokens || 0,
        outputTokens: totals._sum.outputTokens || 0,
        estimatedCost: decimalString(totals._sum.estimatedCost),
        averageLatencyMs: totals._avg.latencyMs == null ? null : Math.round(totals._avg.latencyMs),
        models: models.map((item) => ({
          model: item.model,
          requestCount: item._count._all,
          inputTokens: item._sum.inputTokens || 0,
          outputTokens: item._sum.outputTokens || 0,
          estimatedCost: decimalString(item._sum.estimatedCost),
        })),
      },
    });
  }));

  return router;
}
