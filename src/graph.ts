import { workflowSchema } from './schema.ts'
import type { EdgeDefinition, ParsedNode, ParsedWorkflow } from './types.ts'

export type CompiledGraph = {
  readonly definition: ParsedWorkflow
  readonly nodes: ReadonlyMap<string, ParsedNode>
  readonly incoming: ReadonlyMap<string, readonly EdgeDefinition[]>
  readonly outgoing: ReadonlyMap<string, readonly EdgeDefinition[]>
  readonly order: readonly string[]
}

/** 校验并复制定义，构建依赖索引，再用 O(V+E) Kahn 算法拒绝循环。 */
export function compileGraph(value: unknown): CompiledGraph {
  const definition = workflowSchema.parse(value)
  const nodes = new Map<string, ParsedNode>()
  const incoming = new Map<string, EdgeDefinition[]>()
  const outgoing = new Map<string, EdgeDefinition[]>()
  const indegree = new Map<string, number>()
  for (const node of definition.nodes) {
    if (nodes.has(node.id)) throw Error('重复节点：' + node.id)
    nodes.set(node.id, node)
    incoming.set(node.id, [])
    outgoing.set(node.id, [])
    indegree.set(node.id, 0)
  }
  const seen = new Set<string>()
  for (const edge of definition.edges) {
    const from = outgoing.get(edge.from)
    const to = incoming.get(edge.to)
    if (!from || !to) throw Error('非法边：' + edge.from + ' → ' + edge.to)
    const key = edge.from + ':' + edge.to
    if (seen.has(key)) throw Error('重复边：' + key)
    seen.add(key)
    from.push(edge)
    to.push(edge)
    indegree.set(edge.to, indegree.get(edge.to)! + 1)
  }
  const order = [...nodes.keys()].filter((id) => indegree.get(id) === 0)
  for (let cursor = 0; cursor < order.length; cursor++) {
    for (const edge of outgoing.get(order[cursor]!)!) {
      const count = indegree.get(edge.to)! - 1
      indegree.set(edge.to, count)
      if (count === 0) order.push(edge.to)
    }
  }
  if (order.length !== nodes.size) throw Error('工作流包含循环依赖')
  return { definition, nodes, incoming, outgoing, order }
}
