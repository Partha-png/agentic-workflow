import { workflowGraphSchema } from "../../modules/workflows/schemas.js";
import { getNodeDefinition } from "../registry/node-registry.js";
import { parseWorkflowGraph } from "../parser/parse-workflow-graph.js";
import { topologicalSort } from "../graph/topological-sort.js";

function formatSchemaIssues(issues) {
  return issues.map((issue) => ({
    code: "INVALID_GRAPH_SHAPE",
    message: issue.message,
    path: issue.path.join("."),
  }));
}

export function validateWorkflowGraph(graph) {
  const parsedInput = workflowGraphSchema.safeParse(graph);
  if (!parsedInput.success) {
    return { isValid: false, errors: formatSchemaIssues(parsedInput.error.issues), topologicalOrder: [] };
  }

  const errors = [];
  const nodeIds = new Set(parsedInput.data.nodes.map((node) => node.id));
  if (parsedInput.data.nodes.length === 0) {
    errors.push({ code: "EMPTY_WORKFLOW", message: "Add at least one node to the workflow" });
  }
  const triggerNodes = parsedInput.data.nodes.filter((node) => getNodeDefinition(node.type)?.kind === "trigger");
  if (triggerNodes.length === 0) {
    errors.push({ code: "MISSING_TRIGGER", message: "A workflow must contain at least one trigger node" });
  } else if (triggerNodes.length > 1) {
    errors.push({ code: "MULTIPLE_TRIGGERS", message: "A workflow must contain exactly one trigger node" });
  }

  for (const node of parsedInput.data.nodes) {
    const definition = getNodeDefinition(node.type);
    if (!definition) {
      errors.push({ code: "UNKNOWN_NODE_TYPE", message: `Unsupported node type: ${node.type}`, nodeId: node.id });
      continue;
    }

    const configResult = definition.configSchema.safeParse(node.config);
    if (!configResult.success) {
      for (const issue of configResult.error.issues) {
        errors.push({
          code: "INVALID_NODE_CONFIG",
          message: `${definition.label}: ${issue.message}`,
          nodeId: node.id,
          path: issue.path.join("."),
        });
      }
    }
  }

  const configuredAiLimit = Number.parseInt(process.env.MAX_AI_NODES_PER_EXECUTION || "20", 10);
  const maxAiNodes = Number.isInteger(configuredAiLimit) && configuredAiLimit > 0 ? configuredAiLimit : 20;
  const aiNodeCount = parsedInput.data.nodes.filter((node) => getNodeDefinition(node.type)?.kind === "action" && node.type.startsWith("ai.")).length;
  if (aiNodeCount > maxAiNodes) {
    errors.push({
      code: "AI_NODE_LIMIT_EXCEEDED",
      message: `A workflow can contain at most ${maxAiNodes} AI nodes per execution`,
    });
  }

  for (const edge of parsedInput.data.edges) {
    if (edge.source === edge.target) {
      errors.push({ code: "SELF_CONNECTION", message: "A node cannot connect to itself", edgeId: edge.id });
      continue;
    }

    const source = parsedInput.data.nodes.find((node) => node.id === edge.source);
    const target = parsedInput.data.nodes.find((node) => node.id === edge.target);
    if (!source || !target) continue;

    const sourceDefinition = getNodeDefinition(source.type);
    const targetDefinition = getNodeDefinition(target.type);
    const sourceHandleIsInvalid = sourceDefinition && (
      sourceDefinition.outputHandles.length === 0
      || (sourceDefinition.outputHandles.length > 1 && !edge.sourceHandle)
      || (edge.sourceHandle && !sourceDefinition.outputHandles.includes(edge.sourceHandle))
    );
    if (sourceHandleIsInvalid) {
      errors.push({ code: "INVALID_SOURCE_HANDLE", message: `Invalid output handle on node ${source.id}`, edgeId: edge.id });
    }
    if (targetDefinition && (targetDefinition.inputHandles.length === 0 || (edge.targetHandle && !targetDefinition.inputHandles.includes(edge.targetHandle)))) {
      errors.push({ code: "INVALID_TARGET_HANDLE", message: `Invalid input handle on node ${target.id}`, edgeId: edge.id });
    }
  }

  // if (nodeIds.size != parsedInput.data.nodes.length) {
  //   errors.push({ code: "DUPLICATE_NODE_ID", message: "Node IDs must be unique" });
  // }

  const parsedGraph = parseWorkflowGraph(parsedInput.data);
  const reachableNodeIds = new Set();
  const nodesToVisit = parsedInput.data.nodes
    .filter((node) => getNodeDefinition(node.type)?.kind === "trigger")
    .map((node) => node.id);
  while (nodesToVisit.length > 0) {
    const nodeId = nodesToVisit.shift();
    if (reachableNodeIds.has(nodeId)) continue;
    reachableNodeIds.add(nodeId);
    for (const downstreamId of parsedGraph.adjacencyList.get(nodeId) || []) {
      nodesToVisit.push(downstreamId);
    }
  }
  for (const node of parsedInput.data.nodes) {
    if (!reachableNodeIds.has(node.id)) {
      errors.push({ code: "UNREACHABLE_NODE", message: "Node cannot be reached from a trigger", nodeId: node.id });
    }
  }

  const sortResult = topologicalSort(parsedGraph.adjacencyList);
  if (sortResult.hasCycle) {
    errors.push({
      code: "CYCLE_DETECTED",
      message: "Workflow must be a directed acyclic graph",
      nodeIds: sortResult.blockedNodeIds,
    });
  }

  return { isValid: errors.length === 0, errors, topologicalOrder: sortResult.order };
}
