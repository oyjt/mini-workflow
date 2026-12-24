import type { CompiledGraph } from './graph.ts'
import { isTerminal } from './state.ts'
import type { NodeRun } from './types.ts'

export type Readiness = 'ready' | 'wait' | 'skip'

/** Phase 2: 所有前驱成功才运行；失败/跳过待所有前驱终结后传播。 */
export function readiness(
  graph: CompiledGraph,
  id: string,
  nodes: Readonly<Record<string, NodeRun>>,
): Readiness {
  const edges = graph.incoming.get(id)
  if (!edges) throw Error('节点不存在：' + id)
  const upstream = edges.map((edge) => nodes[edge.from]!)
  if (upstream.some((node) => !isTerminal(node.status))) return 'wait'
  return upstream.every((node) => node.status === 'succeeded') ? 'ready' : 'skip'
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
