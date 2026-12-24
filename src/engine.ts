import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { compileGraph, type CompiledGraph } from './graph.ts'
import { ExecutorRegistry } from './executor.ts'
import { ReadyQueue, readiness } from './scheduler.ts'
import { isRunTerminal, isTerminal, transitionNode, transitionRun } from './state.ts'
import { MemoryStore, type RunStore } from './storage/memory.ts'
import type { JsonValue, NodeRun, WorkflowRun, WorkflowDefinition } from './types.ts'

type Completion =
  | { id: string; attempt: number; ok: true; output: JsonValue }
  | { id: string; attempt: number; ok: false; error: string }

export interface EngineOptions {
  maxConcurrency?: number
  store?: RunStore
}

/** 单进程依赖驱动引擎；每次完成事件释放并发槽，而非整层 Promise.all 屏障。 */
export class WorkflowEngine {
  readonly registry: ExecutorRegistry
  readonly store: RunStore
  readonly maxConcurrency: number
  private readonly executing = new Set<string>()

  constructor(registry: ExecutorRegistry, options: EngineOptions = {}) {
    this.registry = registry
    this.store = options.store ?? new MemoryStore()
    this.maxConcurrency = z
      .int()
      .min(1)
      .max(100)
      .parse(options.maxConcurrency ?? 4)
  }

  /** 复制并校验定义，创建独立运行快照。 */
  createRun(definition: WorkflowDefinition, input: JsonValue = null): string {
    const graph = compileGraph(definition)
    for (const node of graph.nodes.values()) {
      if (node.kind !== 'task' || node.join !== 'all_success' || node.retry || node.timeoutMs) {
        throw Error('当前阶段尚未支持该节点控制策略：' + node.id)
      }
      this.registry.get(node.executor!)
    }
    if (graph.definition.edges.some((edge) => edge.when)) throw Error('当前阶段尚未支持条件边')
    const now = Date.now()
    const id = randomUUID()
    const nodes: Record<string, NodeRun> = Object.fromEntries(
      graph.order.map((nodeId) => [nodeId, { id: nodeId, status: 'pending', attempts: 0 }]),
    )
    this.store.create({
      id,
      definition: graph.definition,
      input: z.json().parse(input),
      status: 'pending',
      nodes,
      maxConcurrency: this.maxConcurrency,
      createdAt: now,
      updatedAt: now,
    })
    return id
  }

  /** 只返回快照，调用方修改返回值不会影响引擎。 */
  getRun(id: string): WorkflowRun {
    return this.store.read(id)
  }

  /**
   * 运行直至当前 DAG 终结，已终结运行直接返回，不重放成功节点。
   * 所有状态更新均同步提交；同一 run 的并发 execute 被拒绝。
   */
  async execute(id: string): Promise<WorkflowRun> {
    const initial = this.store.read(id)
    if (isRunTerminal(initial.status)) return initial
    if (this.executing.has(id) || initial.status === 'running') throw Error('工作流正在运行')
    const graph = compileGraph(initial.definition)
    this.executing.add(id)
    try {
      this.store.update(id, (run) => Object.assign(run, transitionRun(run, 'running')))
      const queue = new ReadyQueue()
      this.propagate(id, graph, queue, graph.order)
      const active = new Set<string>()
      const completed: Completion[] = []
      let wake: (() => void) | undefined

      while (true) {
        while (queue.size > 0 && active.size < initial.maxConcurrency) {
          const nodeId = queue.pop()!
          const claimed = this.store.update(id, (run) => {
            const current = run.nodes[nodeId]!
            run.nodes[nodeId] = {
              ...transitionNode(current, 'running'),
              attempts: current.attempts + 1,
            }
          })
          active.add(nodeId)
          void this.invoke(claimed, nodeId, graph).then((result) => {
            completed.push(result)
            wake?.()
          })
        }
        if (active.size === 0) break
        if (completed.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve
          })
          wake = undefined
        }
        while (completed.length > 0) {
          const result = completed.shift()!
          active.delete(result.id)
          this.store.update(id, (run) => {
            const node = run.nodes[result.id]!
            if (node.status !== 'running' || node.attempts !== result.attempt) {
              throw Error('节点尝试不匹配')
            }
            run.nodes[result.id] = result.ok
              ? { ...transitionNode(node, 'succeeded'), output: result.output }
              : { ...transitionNode(node, 'failed'), error: result.error }
          })
          this.propagate(
            id,
            graph,
            queue,
            graph.outgoing.get(result.id)!.map((edge) => edge.to),
          )
        }
      }
      return this.store.update(id, (run) => {
        const nodes = Object.values(run.nodes)
        if (nodes.some((node) => !isTerminal(node.status))) throw Error('无就绪节点且工作流未结束')
        Object.assign(
          run,
          transitionRun(
            run,
            nodes.some((node) => node.status === 'failed') ? 'failed' : 'succeeded',
          ),
        )
      })
    } finally {
      this.executing.delete(id)
    }
  }

  private propagate(
    id: string,
    graph: CompiledGraph,
    queue: ReadyQueue,
    candidates: readonly string[],
  ) {
    const work = [...candidates]
    this.store.update(id, (run) => {
      for (let i = 0; i < work.length; i++) {
        const nodeId = work[i]!
        const node = run.nodes[nodeId]!
        if (node.status !== 'pending') continue
        const decision = readiness(graph, nodeId, run.nodes)
        if (decision === 'ready') {
          run.nodes[nodeId] = transitionNode(node, 'ready')
          queue.push(nodeId)
        } else if (decision === 'skip') {
          run.nodes[nodeId] = transitionNode(node, 'skipped')
          for (const edge of graph.outgoing.get(nodeId)!) work.push(edge.to)
        }
      }
    })
  }

  private async invoke(run: WorkflowRun, id: string, graph: CompiledGraph): Promise<Completion> {
    const attempt = run.nodes[id]!.attempts
    try {
      const definition = graph.nodes.get(id)!
      const upstream = Object.fromEntries(
        graph.incoming
          .get(id)!
          .filter((edge) => run.nodes[edge.from]!.status === 'succeeded')
          .map((edge) => [edge.from, run.nodes[edge.from]!.output ?? null]),
      )
      const output = await this.registry.get(definition.executor!)({
        runId: run.id,
        nodeId: id,
        attempt,
        idempotencyKey: run.id + ':' + id,
        input: run.input,
        upstream,
        config: definition.config ?? null,
        signal: new AbortController().signal,
      })
      return { id, attempt, ok: true, output: z.json().parse(output) }
    } catch (error) {
      return {
        id,
        attempt,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }
}
