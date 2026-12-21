import { parseWorkflowGraph } from "../parser/parse-workflow-graph.js";
import { topologicalSort } from "../graph/topological-sort.js";
import { validateWorkflowGraph } from "../validator/validate-workflow-graph.js";
import { createExecutionContext } from "../state/create-execution-context.js";
import { executeNode } from "../executor/execute-node.js";

function getNodeInput(nodeId, graph, context, activeIncomingEdges) {
  const upstreamIds = graph.reverseAdjacencyList.get(nodeId) || [];
  const activeUpstreamIds = upstreamIds.filter((upstreamId) => activeIncomingEdges.has(`${upstreamId}->${nodeId}`));
  if (activeUpstreamIds.length === 0) return context.triggerInput;
  if (activeUpstreamIds.length === 1) return context.nodeOutputs.get(activeUpstreamIds[0]);

  const input = {};
  for (const upstreamId of activeUpstreamIds) input[upstreamId] = context.nodeOutputs.get(upstreamId);
  return input;
}

/** Run a validated graph with bounded concurrency and persist transitions through hooks. */
export async function runWorkflow({ graph: rawGraph, workflowId, executionId, requestId, userId, triggerInput = null, concurrency = 4, hooks = {}, completedNodeOutputs = {}, shouldCancel = async () => false }) {
  const validation = validateWorkflowGraph(rawGraph);
  if (!validation.isValid) {
    return { status: "FAILED", errorMessage: "Workflow graph validation failed", validation, nodeStatuses: {} };
  }

  const graph = parseWorkflowGraph(rawGraph);
  const sortResult = topologicalSort(graph.adjacencyList);
  const context = createExecutionContext({ workflowId, executionId, requestId, userId, triggerInput });
  const remainingIncoming = new Map();
  const activeIncomingCount = new Map();
  const activeIncomingEdges = new Set();
  const readyNodeIds = [];

  for (const node of graph.nodes) {
    const dependencyCount = graph.reverseAdjacencyList.get(node.id).length;
    remainingIncoming.set(node.id, dependencyCount);
    activeIncomingCount.set(node.id, 0);
    const isCompleted = Object.hasOwn(completedNodeOutputs, node.id);
    context.nodeStatuses.set(node.id, isCompleted ? "COMPLETED" : "PENDING");
    if (isCompleted) context.nodeOutputs.set(node.id, completedNodeOutputs[node.id]);
    else if (dependencyCount === 0) readyNodeIds.push(node.id);
  }

  async function resolveEdge(sourceId, targetId, isActive) {
    if (isActive) {
      activeIncomingCount.set(targetId, activeIncomingCount.get(targetId) + 1);
      activeIncomingEdges.add(`${sourceId}->${targetId}`);
    }
    const left = remainingIncoming.get(targetId) - 1;
    remainingIncoming.set(targetId, left);
    if (left !== 0) return;

    if (context.nodeStatuses.get(targetId) === "COMPLETED") return;
    if (activeIncomingCount.get(targetId) > 0) {
      readyNodeIds.push(targetId);
      return;
    }

    context.nodeStatuses.set(targetId, "SKIPPED");
    await hooks.onNodeSkipped?.(targetId);
    for (const downstreamId of graph.adjacencyList.get(targetId)) {
      await resolveEdge(targetId, downstreamId, false);
    }
  }

  // Rebuild branch/dependency state for work completed by an earlier queue attempt.
  for (const nodeId of sortResult.order) {
    if (context.nodeStatuses.get(nodeId) !== "COMPLETED") continue;
    const node = graph.nodesById.get(nodeId);
    const output = context.nodeOutputs.get(nodeId);
    for (const edge of graph.edges.filter((item) => item.source === nodeId)) {
      const isActive = node.type !== "logic.condition" || edge.sourceHandle === output?.branch;
      await resolveEdge(nodeId, edge.target, isActive);
    }
  }

  async function cancelPendingNodes() {
    for (const [nodeId, status] of context.nodeStatuses.entries()) {
      if (status === "PENDING") {
        context.nodeStatuses.set(nodeId, "SKIPPED");
        await hooks.onNodeSkipped?.(nodeId);
      }
    }
    return {
      status: "CANCELLED",
      errorMessage: null,
      nodeStatuses: Object.fromEntries(context.nodeStatuses),
      nodeOutputs: Object.fromEntries(context.nodeOutputs),
      topologicalOrder: sortResult.order,
    };
  }

  while (readyNodeIds.length > 0) {
    if (await shouldCancel()) return cancelPendingNodes();
    const batch = readyNodeIds.splice(0, Math.max(1, concurrency));
    const batchResults = await Promise.all(batch.map(async (nodeId) => {
      const node = graph.nodesById.get(nodeId);
      const input = getNodeInput(nodeId, graph, context, activeIncomingEdges);
      context.nodeStatuses.set(nodeId, "RUNNING");
      await hooks.onNodeStarted?.(node, input);
      try {
        const output = await executeNode(node, input, context, {
          log: async (logNodeId, level, message) => {
            context.logs.push({ nodeId: logNodeId, level, message, createdAt: new Date() });
            await hooks.onLog?.(logNodeId, level, message);
          },
          onUsage: async (usageNodeId, usage) => hooks.onUsage?.(usageNodeId, usage),
          getAiProviderKey: hooks.getAiProviderKey
            ? () => hooks.getAiProviderKey()
            : undefined,
          executeIntegration: hooks.executeIntegration
            ? (integrationNode, nodeInput, nodeContext, executorHooks) => hooks.executeIntegration(integrationNode, nodeInput, nodeContext, executorHooks)
            : undefined,
        });
        context.nodeOutputs.set(nodeId, output);
        context.nodeStatuses.set(nodeId, "COMPLETED");
        await hooks.onNodeCompleted?.(node, input, output);
        return { nodeId, output, error: null };
      } catch (error) {
        context.nodeStatuses.set(nodeId, "FAILED");
        await hooks.onNodeFailed?.(node, input, error);
        return { nodeId, output: null, error };
      }
    }));

    const failedNode = batchResults.find((result) => result.error);
    if (failedNode) {
      for (const [nodeId, status] of context.nodeStatuses.entries()) {
        if (status === "PENDING") {
          context.nodeStatuses.set(nodeId, "SKIPPED");
          await hooks.onNodeSkipped?.(nodeId);
        }
      }
      return {
        status: "FAILED",
        errorMessage: failedNode.error.message,
        nodeStatuses: Object.fromEntries(context.nodeStatuses),
        nodeOutputs: Object.fromEntries(context.nodeOutputs),
        topologicalOrder: sortResult.order,
      };
    }

    for (const result of batchResults) {
      const node = graph.nodesById.get(result.nodeId);
      const outgoingEdges = graph.edges.filter((edge) => edge.source === result.nodeId);
      for (const edge of outgoingEdges) {
        const targetId = edge.target;
        let isActive = true;
        if (node.type === "logic.condition") isActive = edge.sourceHandle === result.output.branch;
        await resolveEdge(result.nodeId, targetId, isActive);
      }
    }
  }

  if (await shouldCancel()) return cancelPendingNodes();

  return {
    status: "COMPLETED",
    errorMessage: null,
    nodeStatuses: Object.fromEntries(context.nodeStatuses),
    nodeOutputs: Object.fromEntries(context.nodeOutputs),
    topologicalOrder: sortResult.order,
  };
}
