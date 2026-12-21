import { Router } from "express";
import { asyncHandler } from "../../utils/async-handler.js";
import { AppError } from "../../utils/app-error.js";
import { loginSchema, registerSchema } from "./schemas.js";
import {
  loginUser,
  registerUser,
  revokeRefreshToken,
  rotateRefreshToken,
} from "./service.js";
import { getRefreshTokenCookieOptions } from "./tokens.js";
import { createRateLimitMiddleware } from "../../middleware/rate-limit.js";

export function createAuthRouter({ prisma, accessTokenSecret, isProduction, redisClient }) {
  const router = Router();
  const cookieOptions = getRefreshTokenCookieOptions(isProduction);
  const registerRateLimit = typeof redisClient?.eval === "function" ? createRateLimitMiddleware({
    redisClient,
    bucket: "auth-register",
    limit: Math.max(1, Number.parseInt(process.env.AUTH_REGISTER_RATE_LIMIT_PER_MINUTE || "5", 10)),
    windowMs: 60_000,
  }) : (_request, _response, next) => next();
  const loginRateLimit = typeof redisClient?.eval === "function" ? createRateLimitMiddleware({
    redisClient,
    bucket: "auth-login",
    limit: Math.max(1, Number.parseInt(process.env.AUTH_LOGIN_RATE_LIMIT_PER_MINUTE || "10", 10)),
    windowMs: 60_000,
  }) : (_request, _response, next) => next();
  const clearCookieOptions = {
    httpOnly: cookieOptions.httpOnly,
    secure: cookieOptions.secure,
    sameSite: cookieOptions.sameSite,
    path: cookieOptions.path,
  };

  router.post("/register", registerRateLimit, asyncHandler(async (request, response) => {
    const input = registerSchema.parse(request.body);
    const session = await registerUser(prisma, input, accessTokenSecret);
    response.cookie("refresh_token", session.refreshToken, cookieOptions);
    response.status(201).json({
      success: true,
      data: { user: session.user, accessToken: session.accessToken },
      message: "Account created",
    });
  }));

  router.post("/login", loginRateLimit, asyncHandler(async (request, response) => {
    const input = loginSchema.parse(request.body);
    const session = await loginUser(prisma, input, accessTokenSecret);
    response.cookie("refresh_token", session.refreshToken, cookieOptions);
    response.json({
      success: true,
      data: { user: session.user, accessToken: session.accessToken },
      message: "Login successful",
    });
  }));

  router.post("/refresh", asyncHandler(async (request, response) => {
    const oldRefreshToken = request.cookies.refresh_token;
    if (!oldRefreshToken) {
      throw new AppError(401, "INVALID_REFRESH_TOKEN", "A valid refresh token is required");
    }

    const session = await rotateRefreshToken(prisma, oldRefreshToken, accessTokenSecret);
    if (!session) {
      response.clearCookie("refresh_token", clearCookieOptions);
      throw new AppError(401, "INVALID_REFRESH_TOKEN", "A valid refresh token is required");
    }

    response.cookie("refresh_token", session.refreshToken, cookieOptions);
    response.json({
      success: true,
      data: { user: session.user, accessToken: session.accessToken },
      message: "Session refreshed",
    });
  }));

  router.post("/logout", asyncHandler(async (request, response) => {
    const refreshToken = request.cookies.refresh_token;
    if (refreshToken) {
      await revokeRefreshToken(prisma, refreshToken);
    }
    response.clearCookie("refresh_token", clearCookieOptions);
    response.json({ success: true, data: {}, message: "Logged out" });
  }));

  return router;
}
