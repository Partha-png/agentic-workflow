import { executeHttpRequest } from "./http-request.js";

function readPath(value, path) {
  let currentValue = value;
  for (const part of path.split(".")) {
    if (currentValue === null || currentValue === undefined) return undefined;
    currentValue = currentValue[part];
  }
  return currentValue;
}

function evaluateCondition(input, config) {
  const actualValue = readPath(input, config.field);
  if (config.operator === "exists") return actualValue !== undefined && actualValue !== null;
  if (config.operator === "equals") return actualValue === config.value;
  if (config.operator === "notEquals") return actualValue !== config.value;
  if (config.operator === "contains") {
    if (typeof actualValue === "string") return actualValue.includes(String(config.value ?? ""));
    if (Array.isArray(actualValue)) return actualValue.includes(config.value);
    return false;
  }
  if (config.operator === "greaterThan") return typeof actualValue === "number" && actualValue > config.value;
  if (config.operator === "lessThan") return typeof actualValue === "number" && actualValue < config.value;
  return false;
}

export async function executeNode(node, input, context, hooks = {}) {
  if (node.type === "trigger.manual" || node.type === "trigger.webhook") return context.triggerInput;

  if (node.type === "logic.condition") {
    const matched = evaluateCondition(input, node.config);
    return { matched, branch: matched ? "true" : "false", value: input };
  }

  if (node.type === "output.log") {
    const message = node.config.message || JSON.stringify(input);
    await hooks.log?.(node.id, "info", message);
    return input;
  }

  if (node.type === "integration.http") {
    if (hooks.executeIntegration) return hooks.executeIntegration(node, input, context, hooks);
    return executeHttpRequest(node, input, context, hooks);
  }

  const aiTaskByNodeType = {
    "ai.generate": "generate",
    "ai.classify": "classify",
    "ai.summarize": "summarize",
    "ai.extract": "extract",
  };
  const aiTask = aiTaskByNodeType[node.type];
  if (aiTask) {
    const aiEngineUrl = (process.env.AI_ENGINE_URL || "http://localhost:8000").replace(/\/$/, "");
    const internalKey = "ENyKxmx2xnHcMigQpcclNdEMbSvg5kNwe7e8EkuvzKE";
    if (!internalKey) throw new Error("AI_ENGINE_API_KEY is not configured for the workflow worker");
    const providerKey = await hooks.getAiProviderKey?.();
    if (!providerKey) throw new Error("Save your Hugging Face API token in AI provider settings before running AI nodes");

    const requestBody = {
      execution_id: context.executionId,
      input,
      model: node.config.model,
    };
    if (node.config.prompt) requestBody.prompt = node.config.prompt;
    if (aiTask === "classify") requestBody.categories = node.config.categories;
    if (aiTask === "extract") requestBody.output_schema = node.config.outputSchema;

    const response = await fetch(`${aiEngineUrl}/internal/v1/inference/${aiTask}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-ai-engine-key": internalKey,
        "x-ai-provider-key": providerKey,
        "x-request-id": context.requestId || context.executionId,
        "x-execution-id": context.executionId,
        "x-node-id": node.id,
        ...(context.userId ? { "x-user-id": context.userId } : {}),
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(Number(process.env.AI_ENGINE_TIMEOUT_MS || 60000)),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.success !== true) {
      throw new Error(payload.error?.message || `AI engine request failed (${response.status})`);
    }
    if (!Object.hasOwn(payload, "result") || !payload.usage) {
      throw new Error("AI engine returned an incomplete inference response");
    }
    await hooks.onUsage?.(node.id, payload.usage);
    return payload.result;
  }

  throw new Error(`No executor is registered for node type ${node.type}`);
}
