import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { compileGraph, type CompiledGraph } from './graph.ts'
import { ExecutorRegistry } from './executor.ts'
import { ReadyQueue, readiness } from './scheduler.ts'
import { isRunTerminal, isTerminal, transitionNode, transitionRun } from './state.ts'
import { MemoryStore, type RunStore } from './storage/memory.ts'
import type {
  ApprovalDecision,
  JsonValue,
  NodeRun,
  WorkflowRun,
  WorkflowDefinition,
} from './types.ts'

type Completion =
  | { id: string; attempt: number; status: 'succeeded'; output: JsonValue }
  | { id: string; attempt: number; status: 'failed' | 'cancelled' | 'uncertain'; error: string }

type Control = {
  active: Map<string, AbortController>
  dirty: Set<string>
  completed: Completion[]
  wake?: () => void
}

export interface EngineOptions {
  maxConcurrency?: number
  store?: RunStore
}

const approvalSchema = z.strictObject({ approved: z.boolean(), output: z.json().optional() })

/** 单进程依赖驱动引擎；完成/批准事件唤醒调度，而非整层 Promise.all 屏障。 */
export class WorkflowEngine {
  readonly registry: ExecutorRegistry
  readonly store: RunStore
  readonly maxConcurrency: number
  private readonly controls = new Map<string, Control>()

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
      if (node.retry || node.timeoutMs)
        throw Error('当前阶段尚未支持重试或超时控制策略：' + node.id)
      if (node.kind === 'task') this.registry.get(node.executor!)
    }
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

  /** 审批决定只消费一次，相同重试幂等，冲突决定拒绝。 */
  approve(id: string, nodeId: string, decision: ApprovalDecision): WorkflowRun {
    const valid = approvalSchema.parse(decision)
    const parsed: ApprovalDecision =
      valid.output === undefined ? { approved: valid.approved } : valid
    const updated = this.store.update(id, (run) => {
      const node = run.nodes[nodeId]
      if (!node) throw Error('审批节点不存在')
      if (node.approval) {
        const { decidedAt: _, ...original } = node.approval
        if (!isDeepStrictEqual(original, parsed)) throw Error('审批已作出不同决定')
        return
      }
      if (node.status !== 'waiting_approval' || run.cancelRequested)
        throw Error('节点不在待审批状态')
      run.nodes[nodeId] = {
        ...transitionNode(node, parsed.approved ? 'succeeded' : 'failed'),
        approval: { ...parsed, decidedAt: Date.now() },
        ...(parsed.approved
          ? { output: parsed.output ?? { approved: true } }
          : { error: '人工拒绝' }),
      }
    })
    const control = this.controls.get(id)
    if (control) {
      control.dirty.add(nodeId)
      control.wake?.()
    }
    return updated
  }

  /** 暂停只阻止领取新任务，不假装可以强制终止正在运行的执行器。 */
  pause(id: string): WorkflowRun {
    const result = this.store.update(id, (run) => {
      if (isRunTerminal(run.status) || run.status === 'uncertain' || run.cancelRequested) return
      run.pauseRequested = true
      if (run.status === 'pending' || run.status === 'waiting_approval')
        Object.assign(run, transitionRun(run, 'paused'))
    })
    this.controls.get(id)?.wake?.()
    return result
  }

  /** 已暂停或等待批准的运行继续使用原快照。 */
  async resume(id: string): Promise<WorkflowRun> {
    if (this.controls.has(id)) throw Error('工作流正在运行，请等待当前任务到达安全边界')
    const run = this.getRun(id)
    if (isRunTerminal(run.status) || run.status === 'uncertain' || run.cancelRequested) return run
    this.store.update(id, (row) => {
      row.pauseRequested = false
    })
    return this.execute(id)
  }

  /** 协作式取消：先标记未领取任务，再发信号给已领取任务。 */
  cancel(id: string): WorkflowRun {
    const updated = this.store.update(id, (run) => {
      if (isRunTerminal(run.status)) return
      run.cancelRequested = true
      run.pauseRequested = false
      for (const node of Object.values(run.nodes)) {
        if (['pending', 'ready', 'waiting_approval', 'retry_wait'].includes(node.status)) {
          run.nodes[node.id] = transitionNode(node, 'cancelled')
        }
      }
      if (run.status !== 'running' && run.status !== 'uncertain')
        Object.assign(run, transitionRun(run, 'cancelled'))
    })
    const control = this.controls.get(id)
    if (control) {
      for (const controller of control.active.values()) controller.abort()
      control.wake?.()
    }
    return updated
  }

  /** 运行至终态、人工等待或暂停安全边界。终态直接返回，不重放成功节点。 */
  async execute(id: string): Promise<WorkflowRun> {
    const initial = this.store.read(id)
    if (this.controls.has(id) || initial.status === 'running') throw Error('工作流正在运行')
    if (isRunTerminal(initial.status) || initial.status === 'uncertain' || initial.pauseRequested)
      return initial
    const graph = compileGraph(initial.definition)
    const control: Control = { active: new Map(), dirty: new Set(), completed: [] }
    this.controls.set(id, control)
    try {
      this.store.update(id, (run) => Object.assign(run, transitionRun(run, 'running')))
      const queue = new ReadyQueue()
      this.propagate(id, graph, queue, graph.order)

      while (true) {
        // 每个已完成节点单独提交，随后只传播其直接下游。
        while (control.completed.length) {
          const result = control.completed.shift()!
          control.active.delete(result.id)
          this.store.update(id, (run) => {
            const node = run.nodes[result.id]!
            if (node.status !== 'running' || node.attempts !== result.attempt)
              throw Error('节点尝试不匹配')
            run.nodes[result.id] =
              result.status === 'succeeded'
                ? { ...transitionNode(node, 'succeeded'), output: result.output }
                : { ...transitionNode(node, result.status), error: result.error }
          })
          control.dirty.add(result.id)
        }
        if (control.dirty.size) {
          const candidates = [...control.dirty].flatMap((nodeId) =>
            graph.outgoing.get(nodeId)!.map((e) => e.to),
          )
          control.dirty.clear()
          this.propagate(id, graph, queue, candidates)
        }

        const state = this.getRun(id)
        if (
          !state.pauseRequested &&
          !state.cancelRequested &&
          !Object.values(state.nodes).some((n) => n.status === 'uncertain')
        ) {
          // 一次扫描队列。审批不占执行槽，即使普通任务已达并发上限仍能挂起等待。
          for (let remaining = queue.size; remaining > 0; remaining--) {
            const nodeId = queue.pop()!
            if (this.getRun(id).nodes[nodeId]!.status !== 'ready') continue
            const definition = graph.nodes.get(nodeId)!
            if (definition.kind === 'approval') {
              this.store.update(id, (run) => {
                run.nodes[nodeId] = transitionNode(run.nodes[nodeId]!, 'waiting_approval')
              })
              continue
            }
            if (control.active.size >= initial.maxConcurrency) {
              queue.push(nodeId)
              continue
            }
            const claimed = this.store.update(id, (run) => {
              const current = run.nodes[nodeId]!
              run.nodes[nodeId] = {
                ...transitionNode(current, 'running'),
                attempts: current.attempts + 1,
              }
            })
            const controller = new AbortController()
            control.active.set(nodeId, controller)
            void this.invoke(claimed, nodeId, graph, controller.signal).then((result) => {
              control.completed.push(result)
              control.wake?.()
            })
          }
        }
        if (control.active.size === 0) break
        if (control.completed.length === 0 && control.dirty.size === 0) {
          await new Promise<void>((resolve) => {
            control.wake = resolve
          })
          control.wake = undefined
        }
      }
      return this.store.update(id, (run) => {
        const nodes = Object.values(run.nodes)
        const status = nodes.some((n) => n.status === 'uncertain')
          ? 'uncertain'
          : run.cancelRequested
            ? 'cancelled'
            : nodes.every((n) => isTerminal(n.status))
              ? nodes.some((n) => n.status === 'failed')
                ? 'failed'
                : 'succeeded'
              : run.pauseRequested
                ? 'paused'
                : nodes.some((n) => n.status === 'waiting_approval')
                  ? 'waiting_approval'
                  : undefined
        if (!status) throw Error('无就绪节点且工作流未结束')
        Object.assign(run, transitionRun(run, status))
      })
    } finally {
      this.controls.delete(id)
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
      if (run.cancelRequested) return
      for (let i = 0; i < work.length; i++) {
        const nodeId = work[i]!
        const node = run.nodes[nodeId]!
        if (node.status === 'ready') {
          queue.push(nodeId)
          continue
        }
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

  private async invoke(
    run: WorkflowRun,
    id: string,
    graph: CompiledGraph,
    signal: AbortSignal,
  ): Promise<Completion> {
    const attempt = run.nodes[id]!.attempts
    const definition = graph.nodes.get(id)!
    try {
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
        config: structuredClone(definition.config ?? null),
        signal,
      })
      return { id, attempt, status: 'succeeded', output: z.json().parse(output) }
    } catch (error) {
      // 取消只能证明信号已发出；非幂等执行失败的外部效果可能未知。
      const status = signal.aborted ? (definition.idempotent ? 'cancelled' : 'uncertain') : 'failed'
      return { id, attempt, status, error: error instanceof Error ? error.message : String(error) }
    }
  }
}
