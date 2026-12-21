import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "../../utils/app-error.js";

function webhookSigningSecret() {
  const secret = process.env.WEBHOOK_SIGNING_SECRET || "";
  if (secret.length < 32) {
    throw new AppError(503, "WEBHOOK_SIGNING_NOT_CONFIGURED", "WEBHOOK_SIGNING_SECRET must be set to at least 32 characters");
  }
  return secret;
}

export function createWebhookSignature(userId, workflowId, nodeId) {
  return createHmac("sha256", webhookSigningSecret())
    .update(`${userId}:${workflowId}:${nodeId}`)
    .digest("hex");
}

export function verifyWebhookSignature(signature, userId, workflowId, nodeId) {
  if (typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(createWebhookSignature(userId, workflowId, nodeId), "hex");
  const supplied = Buffer.from(signature, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
