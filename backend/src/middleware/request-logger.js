import { randomUUID } from "node:crypto";
import { logger } from "../utils/logger.js";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

export function safeRequestPath(path) {
  return path.replace(/^(\/api\/v1\/webhooks\/[^/]+\/[^/]+\/)[^/]+$/, "$1[redacted]");
}

export function requestLogger(request, response, next) {
  const suppliedId = request.get("x-request-id");
  const requestId = suppliedId && REQUEST_ID_PATTERN.test(suppliedId) ? suppliedId : randomUUID();
  const startedAt = process.hrtime.bigint();

  request.requestId = requestId;
  response.setHeader("X-Request-Id", requestId);
  response.once("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    logger.info("http.request", {
      requestId,
      method: request.method,
      path: safeRequestPath(request.path),
      statusCode: response.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
      userId: request.user?.id,
    });
  });
  next();
}
