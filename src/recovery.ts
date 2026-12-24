import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { compileGraph } from './graph.ts'
import { hasRetryBudget, retryDelay } from './retry.ts'
import { finishAttempt, transitionNode, transitionRun } from './state.ts'
import type { ReconciliationDecision, WorkflowRun } from './types.ts'

const reason = z.string().trim().min(1).max(4000)
const decisionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('succeeded'), output: z.json(), reason }),
  z.strictObject({
    action: z.literal('failed'),
    error: z.string().trim().min(1).max(4000),
    reason,
  }),
  z.strictObject({ action: z.literal('retry'), reason }),
])

/**
 * 只处理上一进程遗留的 running。调用者必须已取得独占的 SQLite owner。
 * 外部效果未知，因此即使可幂等重试，上一尝试也保留 uncertain。
 */
export function recoverRun(run: WorkflowRun, now = Date.now()): WorkflowRun {
  if (run.status !== 'running') throw Error('仅支持恢复中断的 running 工作流')
  const graph = compileGraph(run.definition),
    nodes = { ...run.nodes }
  for (const node of Object.values(nodes)) {
    if (node.status !== 'running') continue
    const definition = graph.nodes.get(node.id)!
    const message = '上一进程在执行结果提交前退出，外部效果未知'
    const finished = finishAttempt(node, node.attempts, 'uncertain', message, now)
    const retry =
      definition.idempotent &&
      !run.cancelRequested &&
      hasRetryBudget(definition.retry, node.attempts)
    nodes[node.id] = retry
      ? {
          ...transitionNode(finished, 'retry_wait'),
          error: message,
          nextAttemptAt: now + retryDelay(definition.retry, node.attempts),
        }
      : { ...transitionNode(finished, 'uncertain'), error: message }
  }
  const unresolved = Object.values(nodes).some((node) => node.status === 'uncertain')
  return transitionRun(
    { ...run, nodes },
    unresolved ? 'uncertain' : run.cancelRequested ? 'cancelled' : 'paused',
  )
}

/** 人工明确判断外部结果或授权一次重试；不改写历史尝试。 */
export function reconcileRun(
  run: WorkflowRun,
  nodeId: string,
  input: ReconciliationDecision,
  now = Date.now(),
): WorkflowRun {
  const decision = decisionSchema.parse(input)
  const node = run.nodes[nodeId]
  if (!node) throw Error('节点不存在')
  if (node.status !== 'uncertain') {
    if (node.reconciliation && node.reconciliation.attempt === node.attempts) {
      const { attempt: _, decidedAt: __, ...previous } = node.reconciliation
      if (isDeepStrictEqual(previous, decision)) return run
    }
    throw Error('节点不处于待核实状态或已作出不同决定')
  }
  if (run.status !== 'uncertain') throw Error('工作流未到达人工核实安全边界')
  if (run.cancelRequested && decision.action === 'retry') throw Error('已请求取消，不允许手工重试')
  const next = transitionNode(node, decision.action === 'retry' ? 'ready' : decision.action)
  next.reconciliation = { ...decision, attempt: node.attempts, decidedAt: now }
  delete next.nextAttemptAt
  delete next.error
  if (decision.action === 'succeeded') next.output = decision.output
  if (decision.action === 'failed') next.error = decision.error
  const nodes = { ...run.nodes, [nodeId]: next }
  const updated = { ...run, nodes }
  if (Object.values(nodes).some((n) => n.status === 'uncertain')) return updated
  return transitionRun(updated, run.cancelRequested ? 'cancelled' : 'paused')
}
