import { z } from "zod";

const emptyConfig = z.record(z.string(), z.unknown());
const httpConfig = z.object({
  url: z.string().url().max(2048),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
  headers: z.record(z.string(), z.string().max(4096)).optional(),
  credentialId: z.string().min(1).max(100).optional(),
  body: z.unknown().optional(),
  timeoutMs: z.number().int().min(100).max(30_000).optional(),
}).superRefine((config, context) => {
  const protectedHeaders = /authorization|cookie|api[-_]?key|token|secret|credential|^host$|^content-length$|^connection$|^transfer-encoding$|^x-request-id$|^x-execution-id$|^x-ai-engine-key$/i;
  for (const name of Object.keys(config.headers || {})) {
    if (protectedHeaders.test(name)) {
      context.addIssue({
        code: "custom",
        path: ["headers", name],
        message: "Store authentication headers as an encrypted integration credential",
      });
    }
  }
});

export const nodeRegistry = {
  "trigger.manual": {
    label: "Manual trigger",
    kind: "trigger",
    configSchema: emptyConfig,
    inputHandles: [],
    outputHandles: ["output"],
  },
  "trigger.webhook": {
    label: "Webhook trigger",
    kind: "trigger",
    configSchema: emptyConfig,
    inputHandles: [],
    outputHandles: ["output"],
  },
  "ai.generate": {
    label: "AI generate",
    kind: "action",
    configSchema: z.object({ prompt: z.string().trim().min(1), model: z.string().trim().min(1).optional() }),
    inputHandles: ["input"],
    outputHandles: ["output"],
  },
  "ai.classify": {
    label: "AI classify",
    kind: "action",
    configSchema: z.object({
      categories: z.array(z.string().trim().min(1)).min(2).max(50),
      prompt: z.string().trim().optional(),
      model: z.string().trim().min(1).optional(),
    }),
    inputHandles: ["input"],
    outputHandles: ["output"],
  },
  "ai.summarize": {
    label: "AI summarize",
    kind: "action",
    configSchema: z.object({
      prompt: z.string().trim().optional(),
      model: z.string().trim().min(1).optional(),
    }),
    inputHandles: ["input"],
    outputHandles: ["output"],
  },
  "ai.extract": {
    label: "AI extract",
    kind: "action",
    configSchema: z.object({
      outputSchema: z.record(z.string(), z.unknown()),
      prompt: z.string().trim().optional(),
      model: z.string().trim().min(1).optional(),
    }),
    inputHandles: ["input"],
    outputHandles: ["output"],
  },
  "logic.condition": {
    label: "Condition",
    kind: "logic",
    configSchema: z.object({
      field: z.string().trim().min(1),
      operator: z.enum(["equals", "notEquals", "contains", "greaterThan", "lessThan", "exists"]),
      value: z.unknown().optional(),
    }),
    inputHandles: ["input"],
    outputHandles: ["true", "false"],
  },
  "integration.http": {
    label: "HTTP request",
    kind: "integration",
    configSchema: httpConfig,
    inputHandles: ["input"],
    outputHandles: ["output"],
  },
  "output.log": {
    label: "Output",
    kind: "output",
    configSchema: z.object({ message: z.string().optional() }),
    inputHandles: ["input"],
    outputHandles: [],
  },
};

export function getNodeDefinition(nodeType) {
  return nodeRegistry[nodeType] || null;
}

export function listNodeTypes() {
  return Object.entries(nodeRegistry).map(([type, definition]) => ({
    type,
    label: definition.label,
    kind: definition.kind,
    inputHandles: [...definition.inputHandles],
    outputHandles: [...definition.outputHandles],
  }));
}
