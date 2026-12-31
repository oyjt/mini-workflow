import { edgeState } from './router.ts'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { compileGraph, type CompiledGraph } from './graph.ts'
import { ExecutorRegistry, ExecutorFailure } from './executor.ts'
import { ReadyQueue, readiness } from './scheduler.ts'
import {
  isRunTerminal,
  isTerminal,
  transitionNode,
  transitionRun,
  beginAttempt,
  finishAttempt,
} from './state.ts'
import {
  retryDelay,
  hasRetryBudget,
  RetryableError,
  UncertainExecutionError,
  TimeoutError,
} from './retry.ts'
import { MemoryStore, type RunStore } from './storage/memory.ts'
import { recoverRun, reconcileRun } from './recovery.ts'
import type {
  ApprovalDecision,
  ReconciliationDecision,
  JsonValue,
  NodeRun,
  WorkflowRun,
  WorkflowDefinition,
  ExecutionInput,
  NodeFailure,
} from './types.ts'

type Completion =
  | { id: string; attempt: number; status: 'succeeded'; output: JsonValue }
  | {
      id: string
      attempt: number
      status: 'failed' | 'cancelled' | 'uncertain' | 'retry_wait'
      error: string
      failure?: NodeFailure
      attemptStatus: 'failed' | 'cancelled' | 'uncertain'
    }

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

/** 仅选择实际激活的成功入边；跳过的条件边不得泄漏上游数据。 */
function executionInput(run: WorkflowRun, id: string, graph: CompiledGraph): ExecutionInput {
  return {
    input: run.input,
    upstream: Object.fromEntries(
      graph.incoming
        .get(id)!
        .filter((edge) => edgeState(edge, run.nodes[edge.from]!) === 'success')
        .map((edge) => [edge.from, run.nodes[edge.from]!.output ?? null]),
    ),
    config: structuredClone(graph.nodes.get(id)!.config ?? null),
  }
}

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
  createRun(definition: WorkflowDefinition, input: JsonValue = null, metadata?: JsonValue): string {
    const graph = compileGraph(definition)
    for (const node of graph.nodes.values()) {
      if (node.kind === 'approval' && (node.retry || node.timeoutMs))
        throw Error('审批节点不支持执行器超时或重试')
      if (node.kind === 'task') this.registry.get(node.executor!)
    }
    const now = Date.now()
    const id = randomUUID()
    const nodes: Record<string, NodeRun> = Object.fromEntries(
      graph.order.map((nodeId) => [
        nodeId,
        { id: nodeId, status: 'pending', attempts: 0, attemptHistory: [] },
      ]),
    )
    this.store.create({
      id,
      definition: graph.definition,
      input: z.json().parse(input),
      ...(metadata === undefined ? {} : { metadata: z.json().parse(metadata) }),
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

  /** 本次 SQLite owner 取得时发现的上一进程遗留运行。 */
  interruptedIds(): string[] {
    return this.store.interruptedIds?.() ?? []
  }

  /** 显式恢复上一进程中断运行，不对当前活执行器做重置。 */
  recover(id: string): WorkflowRun {
    if (this.controls.has(id)) throw Error('当前运行仍有活动执行器')
    if (!this.store.recoverInterrupted) throw Error('存储不支持进程中断恢复')
    return this.store.recoverInterrupted(id, (run) => Object.assign(run, recoverRun(run)))
  }

  /** 操作员记录核实依据，决定已完成、失败或显式授权一次重试。 */
  reconcile(id: string, nodeId: string, decision: ReconciliationDecision): WorkflowRun {
    if (this.controls.has(id)) throw Error('请先等待当前运行到达安全边界')
    return this.store.update(id, (run) => Object.assign(run, reconcileRun(run, nodeId, decision)))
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
          ? { output: parsed.output === undefined ? { approved: true } : parsed.output }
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
          delete run.nodes[node.id]!.nextAttemptAt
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
            const finished = finishAttempt(
              node,
              result.attempt,
              result.status === 'succeeded' ? 'succeeded' : result.attemptStatus,
              result.status === 'succeeded' ? undefined : result.error,
              Date.now(),
              result.status === 'succeeded' ? undefined : result.failure,
            )
            if (result.status === 'succeeded') {
              run.nodes[result.id] = {
                ...transitionNode(finished, 'succeeded'),
                output: result.output,
              }
            } else if (result.status === 'retry_wait' && !run.cancelRequested) {
              run.nodes[result.id] = {
                ...transitionNode(finished, 'retry_wait'),
                error: result.error,
                ...(result.failure ? { failure: result.failure } : {}),
                nextAttemptAt:
                  Date.now() + retryDelay(graph.nodes.get(result.id)!.retry, result.attempt),
              }
            } else {
              run.nodes[result.id] = {
                ...transitionNode(
                  finished,
                  result.status === 'retry_wait' ? 'cancelled' : result.status,
                ),
                error: result.error,
                ...(result.failure ? { failure: result.failure } : {}),
              }
            }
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

        let state = this.getRun(id)
        const blocked =
          state.pauseRequested ||
          state.cancelRequested ||
          Object.values(state.nodes).some((n) => n.status === 'uncertain')
        if (!blocked) {
          const now = Date.now()
          const due = Object.values(state.nodes).filter(
            (n) => n.status === 'retry_wait' && (n.nextAttemptAt ?? Infinity) <= now,
          )
          if (due.length) {
            state = this.store.update(id, (run) => {
              for (const n of due) {
                run.nodes[n.id] = transitionNode(run.nodes[n.id]!, 'ready')
                delete run.nodes[n.id]!.nextAttemptAt
                queue.push(n.id)
              }
            })
          }
          // 一次扫描队列。审批不占执行槽，即使普通任务已达并发上限仍能挂起等待。
          for (let remaining = queue.size; remaining > 0; remaining--) {
            const nodeId = queue.pop()!
            if (this.getRun(id).nodes[nodeId]!.status !== 'ready') continue
            const definition = graph.nodes.get(nodeId)!
            if (definition.kind === 'approval') {
              this.store.update(id, (run) => {
                run.nodes[nodeId] = {
                  ...transitionNode(run.nodes[nodeId]!, 'waiting_approval'),
                  input: executionInput(run, nodeId, graph),
                }
              })
              continue
            }
            if (control.active.size >= initial.maxConcurrency) {
              queue.push(nodeId)
              continue
            }
            const claimed = this.store.update(id, (run) => {
              run.nodes[nodeId] = beginAttempt(
                run.nodes[nodeId]!,
                id,
                Date.now(),
                executionInput(run, nodeId, graph),
              )
            })
            const controller = new AbortController()
            control.active.set(nodeId, controller)
            void this.invoke(claimed, nodeId, graph, controller).then((result) => {
              control.completed.push(result)
              control.wake?.()
            })
          }
        }
        // 退避等待不占执行槽。任务完成、审批、暂停、取消都能提前唤醒等待。
        state = this.getRun(id)
        const retries =
          !state.pauseRequested &&
          !state.cancelRequested &&
          !Object.values(state.nodes).some((n) => n.status === 'uncertain')
            ? Object.values(state.nodes)
                .filter((n) => n.status === 'retry_wait')
                .map((n) => n.nextAttemptAt ?? Infinity)
            : []
        const nextAt = retries.length ? Math.min(...retries) : Infinity
        if (control.active.size === 0 && nextAt === Infinity) break
        if (control.completed.length === 0 && control.dirty.size === 0) {
          let timer: ReturnType<typeof setTimeout> | undefined
          await new Promise<void>((resolve) => {
            control.wake = resolve
            if (Number.isFinite(nextAt))
              timer = setTimeout(resolve, Math.max(0, nextAt - Date.now()))
          })
          if (timer) clearTimeout(timer)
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

  /** 返工复用结果沿冻结谱系追溯，不能把人工补录当作执行器成功回执。 */
  private executedOutput(run: WorkflowRun, id: string): boolean {
    const seen = new Set<string>()
    let current = run
    while (!seen.has(current.id)) {
      seen.add(current.id)
      const node = current.nodes[id]
      if (node?.status !== 'succeeded') return false
      const latest = node.attemptHistory?.at(-1)
      if (latest?.status === 'succeeded' && latest.attempt === node.attempts) return true
      if (!current.rework?.reused.includes(id) || node.attempts !== 0) return false
      try {
        const parent = this.store.read(current.rework.parentId)
        if (!isDeepStrictEqual(node.output, parent.nodes[id]?.output)) return false
        current = parent
      } catch {
        return false
      }
    }
    return false
  }

  private async invoke(
    run: WorkflowRun,
    id: string,
    graph: CompiledGraph,
    controller: AbortController,
  ): Promise<Completion> {
    const attempt = run.nodes[id]!.attempts
    const definition = graph.nodes.get(id)!
    const signal = controller.signal
    const timer = definition.timeoutMs
      ? setTimeout(() => controller.abort(new TimeoutError()), definition.timeoutMs)
      : undefined
    try {
      const input = executionInput(run, id, graph)
      const output = await this.registry.get(definition.executor!)({
        runId: run.id,
        nodeId: id,
        attempt,
        idempotencyKey: run.id + ':' + id,
        ...input,
        executedUpstream: Object.keys(input.upstream).filter((source) =>
          this.executedOutput(run, source),
        ),
        signal,
      })
      signal.throwIfAborted()
      return { id, attempt, status: 'succeeded', output: z.json().parse(output) }
    } catch (error) {
      const timedOut = signal.reason instanceof TimeoutError
      const message = timedOut
        ? '节点执行超时'
        : signal.aborted
          ? '节点执行已取消'
          : error instanceof Error
            ? error.message
            : String(error)
      const uncertain =
        error instanceof UncertainExecutionError || (signal.aborted && !definition.idempotent)
      // 中断的状态和错误码仍由 Core 决定；可信执行器已观测的回执/用量仅保留为失败详情。
      const interruption = (code: 'timeout' | 'cancelled'): NodeFailure => ({
        code,
        ...(error instanceof ExecutorFailure && error.failure.detail !== undefined
          ? { detail: error.failure.detail }
          : {}),
      })
      if (signal.aborted && !timedOut) {
        const status = uncertain ? 'uncertain' : 'cancelled'
        return {
          id,
          attempt,
          status,
          error: message,
          attemptStatus: status,
          failure: interruption('cancelled'),
        }
      }
      if (
        !(error instanceof ExecutorFailure) &&
        (definition.idempotent || error instanceof RetryableError) &&
        hasRetryBudget(definition.retry, attempt)
      )
        return {
          id,
          attempt,
          status: 'retry_wait',
          error: message,
          attemptStatus: uncertain ? 'uncertain' : 'failed',
          ...(timedOut ? { failure: interruption('timeout') } : {}),
        }
      const status = uncertain ? 'uncertain' : 'failed'
      return {
        id,
        attempt,
        status,
        error: message,
        attemptStatus: status,
        ...(timedOut
          ? { failure: interruption('timeout') }
          : !signal.aborted && error instanceof ExecutorFailure
            ? { failure: error.failure }
            : {}),
      }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}
