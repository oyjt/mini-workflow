import type { Connection, Edge, Node, Viewport } from '@xyflow/react'
import { compileGraph } from '../../../src/graph.ts'
import type { EdgeDefinition, NodeDefinition, NodeStatus } from '../../../src/types.ts'
import { branchRule, edgeHandle, inferType } from '../../../studio/document.ts'
import type { NodeMeta, WorkflowDocument } from '../../../studio/document.ts'
export type StudioNode = Node<
  { definition: NodeDefinition; meta: NodeMeta; direction: 'LR' | 'TB'; status?: NodeStatus },
  'workflow'
>
export type StudioEdge = Edge<{
  definition: EdgeDefinition
  route?: 'success' | 'failure' | 'skip' | 'pending'
  /** 纯画布临时侧边走线，不写入定义或布局。 */
  displayLane?: { direction: 'LR' | 'TB'; coordinate: number }
}>
export type FlowData = { nodes: StudioNode[]; edges: StudioEdge[]; viewport: Viewport }
export function edgeId(from: string, to: string) {
  return from + ':' + to
}
/** React Flow 临时属性仅存在画布，不进入定义或布局。 */
export function toFlow(doc: WorkflowDocument): FlowData {
  const direction = doc.layout.direction ?? 'LR'
  const nodes: StudioNode[] = doc.definition.nodes.map((definition) => ({
    id: definition.id,
    type: 'workflow',
    position: doc.layout.nodes[definition.id] ?? { x: 0, y: 0 },
    data: {
      definition: structuredClone(definition),
      meta: structuredClone(
        doc.meta[definition.id] ?? { type: inferType(definition), title: definition.id },
      ),
      direction,
    },
  }))
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const edges: StudioEdge[] = doc.definition.edges.map((definition) => {
    const handle = edgeHandle(definition, byId.get(definition.from)!.data.meta.type)
    return {
      id: edgeId(definition.from, definition.to),
      source: definition.from,
      target: definition.to,
      sourceHandle: handle,
      targetHandle: 'in',
      type: 'smoothstep',
      label: handle === 'out' ? (definition.when ? definition.when.op : undefined) : handle,
      data: { definition: structuredClone(definition) },
    }
  })
  return { nodes, edges, viewport: { ...doc.layout.viewport } }
}
export function fromFlow(
  id: string,
  name: string,
  version: number,
  flow: FlowData,
  direction: 'LR' | 'TB',
): WorkflowDocument {
  return {
    name,
    version,
    definition: {
      id,
      nodes: flow.nodes.map((n) => structuredClone(n.data.definition)),
      edges: flow.edges.map((e) => ({
        ...structuredClone(e.data?.definition ?? { from: e.source, to: e.target }),
        from: e.source,
        to: e.target,
      })),
    },
    layout: {
      nodes: Object.fromEntries(flow.nodes.map((n) => [n.id, { ...n.position }])),
      viewport: { ...flow.viewport },
      direction,
    },
    meta: Object.fromEntries(flow.nodes.map((n) => [n.id, structuredClone(n.data.meta)])),
  }
}
export function connectionError(
  connection: Connection,
  nodes: StudioNode[],
  edges: StudioEdge[],
  reconnectId?: string,
): string | undefined {
  const { source, target, sourceHandle, targetHandle } = connection
  if (!source || !target || source === target) return '不能连接自身或缺失节点'
  const a = nodes.find((n) => n.id === source),
    b = nodes.find((n) => n.id === target)
  if (
    !a ||
    !b ||
    a.data.meta.type === 'end' ||
    b.data.meta.type === 'start' ||
    targetHandle !== 'in'
  )
    return '端口无效'
  if (
    a.data.meta.type === 'condition'
      ? !['true', 'false'].includes(sourceHandle ?? '')
      : sourceHandle !== 'out'
  )
    return '源端口无效'
  const other = edges.filter((e) => e.id !== reconnectId)
  if (other.some((e) => e.source === source && e.target === target)) return '重复连线'
  try {
    compileGraph({
      id: 'draft',
      nodes: nodes.map((n) => n.data.definition),
      edges: [
        ...other.map((e) => e.data?.definition ?? { from: e.source, to: e.target }),
        { from: source, to: target, when: branchRule(sourceHandle) },
      ],
    })
  } catch (e) {
    return e instanceof Error ? e.message : '无效工作流'
  }
}
export function connectionEdge(c: Connection): StudioEdge {
  return {
    id: edgeId(c.source, c.target),
    source: c.source,
    target: c.target,
    sourceHandle: c.sourceHandle,
    targetHandle: c.targetHandle,
    type: 'smoothstep',
    label: c.sourceHandle === 'out' ? undefined : c.sourceHandle,
    data: {
      definition: {
        from: c.source,
        to: c.target,
        ...(branchRule(c.sourceHandle) ? { when: branchRule(c.sourceHandle) } : {}),
      },
    },
  }
}
