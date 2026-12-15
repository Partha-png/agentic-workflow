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

export function createAuthRouter({ prisma, accessTokenSecret, isProduction }) {
  const router = Router();
  const cookieOptions = getRefreshTokenCookieOptions(isProduction);
  const clearCookieOptions = {
    httpOnly: cookieOptions.httpOnly,
    secure: cookieOptions.secure,
    sameSite: cookieOptions.sameSite,
    path: cookieOptions.path,
  };

  router.post("/register", asyncHandler(async (request, response) => {
    const input = registerSchema.parse(request.body);
    const session = await registerUser(prisma, input, accessTokenSecret);
    response.cookie("refresh_token", session.refreshToken, cookieOptions);
    response.status(201).json({
      success: true,
      data: { user: session.user, accessToken: session.accessToken },
      message: "Account created",
    });
  }));

  router.post("/login", asyncHandler(async (request, response) => {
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
