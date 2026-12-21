import { createHash } from "node:crypto";
import { AppError } from "../utils/app-error.js";

const INCREMENT_WITH_TTL = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('PTTL', KEYS[1]) }
`;

export function createRateLimitMiddleware({ redisClient, bucket, limit, windowMs, identity = (request) => request.ip || request.socket.remoteAddress || "unknown" }) {
  const effectiveLimit = Number.isInteger(limit) && limit > 0 ? limit : 1;
  const effectiveWindowMs = Number.isInteger(windowMs) && windowMs > 0 ? windowMs : 60_000;
  return async (request, response, next) => {
    try {
  
      if (!redisClient?.isReady) {
        throw new AppError(
          503,
          "RATE_LIMIT_UNAVAILABLE",
          "Request protection is temporarily unavailable"
        );
      }

      const rawIdentity = String(identity(request));
      const identityHash = createHash("sha256").update(rawIdentity).digest("hex").slice(0, 32);
      const key = `rate-limit:${bucket}:${identityHash}`;
      const result = await redisClient.eval(INCREMENT_WITH_TTL, {
        keys: [key],
        arguments: [String(effectiveWindowMs)],
      });
      const count = Number(result?.[0]);
      const ttlMs = Math.max(0, Number(result?.[1]) || effectiveWindowMs);
      const remaining = Math.max(0, effectiveLimit - count);
      response.setHeader("RateLimit-Limit", String(effectiveLimit));
      response.setHeader("RateLimit-Remaining", String(remaining));
      response.setHeader("RateLimit-Reset", String(Math.ceil(ttlMs / 1000)));

      if (count > effectiveLimit) {
        const retryAfterSeconds = Math.max(1, Math.ceil(ttlMs / 1000));
        response.setHeader("Retry-After", String(retryAfterSeconds));
        response.status(429).json({
          success: false,
          error: { code: "RATE_LIMITED", message: "Too many requests; try again shortly" },
        });
        return;
      }
      next();
    }
    catch (error) {
      if (error instanceof AppError) {
        return next(error);
      }
    
      next(new AppError(
        503,
        "RATE_LIMIT_UNAVAILABLE",
        "Request protection is temporarily unavailable"
      ));
    }
  };
}