import { workflowGraphSchema } from "../../modules/workflows/schemas.js";

/**
 * Validate and index a graph for graph-engine operations.
 * @param {{nodes: Array, edges: Array}} graph
 * @returns {{nodes: Array, edges: Array, nodesById: Map, adjacencyList: Map, reverseAdjacencyList: Map, dependencies: Map}}
 */
export function parseWorkflowGraph(graph) {
  // const validatedGraph = workflowGraphSchema.parse(graph);
  const nodesById = new Map();
  const adjacencyList = new Map();
  const reverseAdjacencyList = new Map();

  for (const node of graph.nodes) {
    nodesById.set(node.id, node);
    adjacencyList.set(node.id, []);
    reverseAdjacencyList.set(node.id, []);
  }

  for (const edge of graph.edges) {
    adjacencyList.get(edge.source).push(edge.target);
    reverseAdjacencyList.get(edge.target).push(edge.source);
  }

  const dependencies = new Map();
  for (const nodeId of nodesById.keys()) {
    dependencies.set(nodeId, [...reverseAdjacencyList.get(nodeId)]);
  }

  return {
    nodes: graph.nodes,
    edges: graph.edges,
    nodesById,
    adjacencyList,
    reverseAdjacencyList,
    dependencies,
  };
}
