import type { EdgeDefinition, NodeDefinition } from '../src/types.ts'

/** 仅计算画布上的跨层直连：定义、绑定、调度、运行数据始终保留所有边。
 * 只在无条件且全成功汇合的路径已覆盖直连时折叠；保守保留条件路由和非全成功汇合。
 */
export function redundantDisplayEdges(
  nodes: readonly NodeDefinition[],
  edges: readonly EdgeDefinition[],
): Set<string> {
  const redundant = new Set<string>()
  // 大图退化为全部显示，避免在主线程进行无界可达性搜索。
  if (nodes.length > 500 || edges.length > 2000) return redundant
  const conditionalTargets = new Set(edges.filter((e) => e.when).map((e) => e.to))
  const safe = new Set(
    nodes
      .filter((n) => (n.join ?? 'all_success') === 'all_success' && !conditionalTargets.has(n.id))
      .map((n) => n.id),
  )
  const adjacency = new Map<string, string[]>()
  for (const e of edges) {
    if (e.when || !safe.has(e.from) || !safe.has(e.to)) continue
    const list = adjacency.get(e.from) ?? []
    list.push(e.to)
    adjacency.set(e.from, list)
  }
  for (const [from, targets] of adjacency) {
    if (targets.length < 2) continue
    const direct = new Set(targets)
    for (const first of direct) {
      const seen = new Set([from, first])
      const queue = [...(adjacency.get(first) ?? [])]
      for (let index = 0; index < queue.length; index++) {
        const next = queue[index]!
        if (seen.has(next)) continue
        seen.add(next)
        if (direct.has(next)) redundant.add(from + ':' + next)
        queue.push(...(adjacency.get(next) ?? []))
      }
    }
  }
  return redundant
}
