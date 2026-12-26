import { edgeState } from '../router.ts'
import { isDeepStrictEqual } from 'node:util'
import type { JsonValue, WorkflowEvent, WorkflowRun } from '../types.ts'

type EventInput = Omit<WorkflowEvent, 'id'>

/** 从同一次事务的前后快照生成观察事件；不以事件回放重建状态。 */
export function deriveEvents(before: WorkflowRun | undefined, after: WorkflowRun): EventInput[] {
  const result: EventInput[] = []
  const add = (type: WorkflowEvent['type'], detail: JsonValue, nodeId?: string) => {
    result.push({
      runId: after.id,
      time: after.updatedAt,
      type,
      detail,
      ...(nodeId ? { nodeId } : {}),
    })
  }
  if (!before)
    add('run_created', {
      status: after.status,
      definition: after.definition.id,
      ...(after.rework ? { rework: { ...after.rework } } : {}),
    })
  else if (before.status !== after.status)
    add('run_status', { from: before.status, to: after.status })
  if (before?.pauseRequested !== after.pauseRequested && after.pauseRequested)
    add('pause_requested', true)
  if (before?.cancelRequested !== after.cancelRequested && after.cancelRequested)
    add('cancel_requested', true)
  for (const node of Object.values(after.nodes)) {
    const old = before?.nodes[node.id]
    if (old && old.status !== node.status)
      add('node_status', { from: old.status, to: node.status }, node.id)
    if (node.approval && !old?.approval)
      add(
        'approval_decided',
        { approved: node.approval.approved, decidedAt: node.approval.decidedAt },
        node.id,
      )
    if (node.reconciliation && !isDeepStrictEqual(old?.reconciliation, node.reconciliation))
      add(
        'reconciled',
        {
          action: node.reconciliation.action,
          reason: node.reconciliation.reason,
          attempt: node.reconciliation.attempt,
          decidedAt: node.reconciliation.decidedAt,
        },
        node.id,
      )
    for (const attempt of node.attemptHistory ?? []) {
      const previous = old?.attemptHistory?.find((a) => a.attempt === attempt.attempt)
      if (!previous)
        add(
          'attempt_started',
          { attempt: attempt.attempt, idempotencyKey: attempt.idempotencyKey },
          node.id,
        )
      if (attempt.status !== 'running' && previous?.status !== attempt.status) {
        add(
          'attempt_finished',
          {
            attempt: attempt.attempt,
            status: attempt.status,
            ...(attempt.error ? { error: attempt.error } : {}),
            ...(attempt.failure ? { failureCode: attempt.failure.code } : {}),
          },
          node.id,
        )
        add(
          'node_log',
          {
            message:
              attempt.status === 'succeeded' ? '执行器成功返回' : (attempt.error ?? attempt.status),
            attempt: attempt.attempt,
          },
          node.id,
        )
      }
    }
  }
  // 路由决定与节点终态同事务保存，不根据浏览器颜色推断。
  for (const edge of after.definition.edges) {
    const state = edgeState(edge, after.nodes[edge.from]!)
    const previous = before ? edgeState(edge, before.nodes[edge.from]!) : 'pending'
    if (state !== 'pending' && previous !== state)
      add('route_selected', { from: edge.from, to: edge.to, state }, edge.from)
  }
  return result
}
