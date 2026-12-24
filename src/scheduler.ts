import type { CompiledGraph } from './graph.ts'
import { edgeState } from './router.ts'
import type { NodeRun } from './types.ts'

export type Readiness = 'ready' | 'wait' | 'skip'

/** 汇合先等待每条边可判定，再依据 join 策略。全未选分支不得复活。 */
export function readiness(
  graph: CompiledGraph,
  id: string,
  nodes: Readonly<Record<string, NodeRun>>,
): Readiness {
  const edges = graph.incoming.get(id)
  const node = graph.nodes.get(id)
  if (!edges || !node) throw Error('节点不存在：' + id)
  if (edges.length === 0) return 'ready'
  const states = edges.map((edge) => edgeState(edge, nodes[edge.from]!))
  if (states.includes('pending')) return 'wait'
  if (node.join === 'all_success') return states.every((s) => s === 'success') ? 'ready' : 'skip'
  if (node.join === 'all_done')
    return states.some((s) => s === 'success' || s === 'failure') ? 'ready' : 'skip'
  return !states.includes('failure') && states.includes('success') ? 'ready' : 'skip'
}

/** FIFO ready queue，Set 防止多个父节点完成时重复入队。 */
export class ReadyQueue {
  private readonly ids: string[] = []
  private readonly queued = new Set<string>()

  get size(): number {
    return this.queued.size
  }

  push(id: string): void {
    if (!this.queued.has(id)) {
      this.queued.add(id)
      this.ids.push(id)
    }
  }

  pop(): string | undefined {
    const id = this.ids.shift()
    if (id !== undefined) this.queued.delete(id)
    return id
  }
}
