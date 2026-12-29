import dagre from '@dagrejs/dagre'
import { redundantDisplayEdges } from '../../../studio/display-edges.ts'
import type { StudioNode, StudioEdge } from './adapter.ts'
/** Dagre 中心坐标换算为 React Flow 左上角，以实际 measured 尺寸优先。 */
export function layoutNodes(
  nodes: StudioNode[],
  edges: StudioEdge[],
  direction: 'LR' | 'TB',
  spacing = { node: 48, rank: 58 },
): StudioNode[] {
  const graph = new dagre.graphlib.Graph()
    .setDefaultEdgeLabel(() => ({}))
    .setGraph({ rankdir: direction, nodesep: spacing.node, ranksep: spacing.rank })
  const sizes = new Map<string, { width: number; height: number }>()
  for (const node of nodes) {
    const size = {
      width: node.measured?.width ?? node.width ?? 216,
      height: node.measured?.height ?? node.height ?? 66,
    }
    sizes.set(node.id, size)
    graph.setNode(node.id, size)
  }
  const redundant = redundantDisplayEdges(
    nodes.map((n) => n.data.definition),
    edges.map((e) => e.data?.definition ?? { from: e.source, to: e.target }),
  )
  for (const edge of edges) if (!redundant.has(edge.id)) graph.setEdge(edge.source, edge.target)
  dagre.layout(graph)
  return nodes.map((n) => {
    const p = graph.node(n.id),
      size = sizes.get(n.id)!
    return {
      ...n,
      data: { ...n.data, direction },
      position: { x: p.x - size.width / 2, y: p.y - size.height / 2 },
    }
  })
}
