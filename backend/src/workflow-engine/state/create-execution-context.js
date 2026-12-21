/**
 * Create data containers shared by node executors during one workflow run.
 * The context does not execute or schedule nodes.
 * @param {{workflowId: string, executionId: string, requestId?: string, userId?: string, triggerInput?: unknown}} input
 */
export function createExecutionContext({ workflowId, executionId, requestId, userId, triggerInput = null }) {
  return {
    workflowId,
    executionId,
    requestId: requestId || executionId,
    userId,
    triggerInput,
    nodeOutputs: new Map(),
    nodeStatuses: new Map(),
    logs: [],
    startedAt: new Date(),
  };
}
