import { Router } from "express";
import { z } from "zod";
import { requireAuthentication } from "../../middleware/require-authentication.js";
import { asyncHandler } from "../../utils/async-handler.js";
import { AppError } from "../../utils/app-error.js";
import { encryptCredential } from "./credential-crypto.js";
import { createRateLimitMiddleware } from "../../middleware/rate-limit.js";

const credentialSchema = z.object({
  name: z.string().trim().min(1).max(100),
  headers: z.record(z.string(), z.string().max(4096)).refine((headers) => Object.keys(headers).length > 0 && Object.keys(headers).length <= 40, {
    message: "Provide between 1 and 40 credential headers",
  }),
}).superRefine((input, context) => {
  const forbiddenHeaders = /^(host|content-length|connection|transfer-encoding|proxy-authorization|x-request-id|x-execution-id|x-ai-engine-key)$/i;
  for (const [name, value] of Object.entries(input.headers)) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name) || /[\r\n]/.test(value) || forbiddenHeaders.test(name)) {
      context.addIssue({ code: "custom", path: ["headers", name], message: "Header name or value is invalid" });
    }
  }
});

const aiProviderKeySchema = z.object({
  apiKey: z.string().trim().min(16).max(4096),
});

const AI_PROVIDER_CREDENTIAL_NAME = "Hugging Face API token";

export function createIntegrationsRouter({ prisma, accessTokenSecret, redisClient }) {
  const router = Router();
  router.use(requireAuthentication({ prisma, accessTokenSecret }));
  const credentialCreateRateLimit = typeof redisClient?.eval === "function"
    ? createRateLimitMiddleware({
      redisClient,
      bucket: "integration-credential-create",
      limit: 20,
      windowMs: 60_000,
      identity: (request) => request.user?.id || request.ip || "unknown",
    })
    : (_request, _response, next) => next();

  router.get("/ai-provider-key", asyncHandler(async (request, response) => {
    const credential = await prisma.integrationCredential.findFirst({
      where: { userId: request.user.id, provider: "huggingface" },
      select: { updatedAt: true },
    });
    response.json({
      success: true,
      data: { provider: "huggingface", configured: Boolean(credential), updatedAt: credential?.updatedAt || null },
    });
  }));

  router.put("/ai-provider-key", credentialCreateRateLimit, asyncHandler(async (request, response) => {
    const input = aiProviderKeySchema.parse(request.body);
    const conflictingHttpCredential = await prisma.integrationCredential.findFirst({
      where: { userId: request.user.id, name: AI_PROVIDER_CREDENTIAL_NAME, provider: null },
      select: { id: true },
    });
    if (conflictingHttpCredential) {
      throw new AppError(409, "AI_PROVIDER_CREDENTIAL_NAME_RESERVED", "Rename the HTTP credential named 'Hugging Face API token' before saving the AI token");
    }
    const credential = await prisma.integrationCredential.upsert({
      where: { userId_provider: { userId: request.user.id, provider: "huggingface" } },
      create: {
        userId: request.user.id,
        name: AI_PROVIDER_CREDENTIAL_NAME,
        provider: "huggingface",
        encryptedHeaders: encryptCredential({ apiKey: input.apiKey }),
      },
      update: {
        name: AI_PROVIDER_CREDENTIAL_NAME,
        encryptedHeaders: encryptCredential({ apiKey: input.apiKey }),
      },
      select: { updatedAt: true },
    });
    response.json({
      success: true,
      data: { provider: "huggingface", configured: true, updatedAt: credential.updatedAt },
      message: "Hugging Face API token saved securely",
    });
  }));

  router.delete("/ai-provider-key", asyncHandler(async (request, response) => {
    await prisma.integrationCredential.deleteMany({
      where: { userId: request.user.id, provider: "huggingface" },
    });
    response.json({ success: true, data: { provider: "huggingface", configured: false }, message: "Hugging Face API token removed" });
  }));

  router.get("/credentials", asyncHandler(async (request, response) => {
    const credentials = await prisma.integrationCredential.findMany({
      where: { userId: request.user.id, provider: null },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, createdAt: true, updatedAt: true },
    });
    response.json({ success: true, data: { credentials } });
  }));

  router.post("/credentials", credentialCreateRateLimit, asyncHandler(async (request, response) => {
    const input = credentialSchema.parse(request.body);
    let credential;
    try {
      credential = await prisma.integrationCredential.create({
        data: {
          userId: request.user.id,
          name: input.name,
          provider: null,
          encryptedHeaders: encryptCredential({ headers: input.headers }),
        },
        select: { id: true, name: true, createdAt: true },
      });
    } catch (error) {
      if (error.code === "P2002") throw new AppError(409, "CREDENTIAL_NAME_EXISTS", "A credential with this name already exists");
      throw error;
    }
    response.status(201).json({ success: true, data: { credential }, message: "Integration credential saved" });
  }));

  router.delete("/credentials/:id", asyncHandler(async (request, response) => {
    const deleted = await prisma.integrationCredential.deleteMany({
      where: { id: request.params.id, userId: request.user.id },
    });
    if (deleted.count === 0) throw new AppError(404, "CREDENTIAL_NOT_FOUND", "Integration credential not found");
    response.json({ success: true, data: {}, message: "Integration credential deleted" });
  }));

  return router;
}
