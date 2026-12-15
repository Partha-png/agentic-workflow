/**
 * Return a topological order using Kahn's algorithm.
 * @param {Map<string, string[]>} adjacencyList
 * @returns {{order: string[], hasCycle: boolean, blockedNodeIds: string[]}}
 */
export function topologicalSort(adjacencyList) {
  const inDegree = new Map();
  for (const nodeId of adjacencyList.keys()) inDegree.set(nodeId, 0);

  for (const targets of adjacencyList.values()) {
    for (const targetId of targets) {
      inDegree.set(targetId, (inDegree.get(targetId) || 0) + 1);
    }
  }

  const readyNodeIds = [];
  for (const [nodeId, degree] of inDegree.entries()) {
    if (degree === 0) readyNodeIds.push(nodeId);
  }

  const order = [];
  let nextReadyIndex = 0;
  while (nextReadyIndex < readyNodeIds.length) {
    const nodeId = readyNodeIds[nextReadyIndex];
    nextReadyIndex += 1;
    order.push(nodeId);

    for (const targetId of adjacencyList.get(nodeId) || []) {
      const updatedDegree = inDegree.get(targetId) - 1;
      inDegree.set(targetId, updatedDegree);
      if (updatedDegree === 0) readyNodeIds.push(targetId);
    }
  }

  const blockedNodeIds = [...inDegree.entries()]
    .filter(([, degree]) => degree > 0)
    .map(([nodeId]) => nodeId);

  return { order, hasCycle: blockedNodeIds.length > 0, blockedNodeIds };
}
