import { createHash, randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_DAYS = Number(process.env.REFRESH_TOKEN_TTL_DAYS || 30);

export function createAccessToken(user, secret) {
  return jwt.sign({}, secret, {
    algorithm: "HS256",
    subject: user.id,
    issuer: "ai-workflow-platform",
    audience: "workflow-platform-api",
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

export function verifyAccessToken(token, secret) {
  return jwt.verify(token, secret, {
    algorithms: ["HS256"],
    issuer: "ai-workflow-platform",
    audience: "workflow-platform-api",
  });
}

export function createRefreshToken() {
  return randomBytes(48).toString("base64url");
}

export function hashRefreshToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function getRefreshTokenExpiry(now = new Date()) {
  return new Date(now.getTime() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
}

export function getRefreshTokenCookieOptions(isProduction) {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/api/v1/auth",
    maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}
