import { z } from "zod";

const emptyConfig = z.record(z.string(), z.unknown());

export const nodeRegistry = {
  "trigger.manual": {
    label: "Manual trigger",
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
    configSchema: z.object({
      url: z.string().url(),
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
    }),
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
