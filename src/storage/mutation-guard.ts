import { isDeepStrictEqual } from 'node:util'
import { isRunTerminal, isTerminal, transitionNode, transitionRun } from '../state.ts'
import type { WorkflowRun } from '../types.ts'

/** 存储事务也检查状态机与不可变定义，不能绕过核心迁移函数。 */
export function assertRunMutation(before: WorkflowRun, after: WorkflowRun): void {
  if (
    before.id !== after.id ||
    before.createdAt !== after.createdAt ||
    before.maxConcurrency !== after.maxConcurrency ||
    !isDeepStrictEqual(before.definition, after.definition) ||
    !isDeepStrictEqual(before.input, after.input) ||
    !isDeepStrictEqual(before.metadata, after.metadata) ||
    !isDeepStrictEqual(before.rework, after.rework) ||
    Object.keys(before.nodes).length !== Object.keys(after.nodes).length
  )
    throw Error('不允许修改运行定义快照')
  if (before.status !== after.status) transitionRun(before, after.status)
  else if (isRunTerminal(before.status) && !isDeepStrictEqual(before, after))
    throw Error('不允许修改终态工作流')
  for (const [id, old] of Object.entries(before.nodes)) {
    const next = after.nodes[id]
    if (!next || next.id !== id) throw Error('不允许修改运行节点')
    if (old.status !== next.status) transitionNode(old, next.status)
    else if (isTerminal(old.status) && !isDeepStrictEqual(old, next))
      throw Error('不允许修改终态节点')
    if (old.approval && !isDeepStrictEqual(old.approval, next.approval))
      throw Error('审批决定不可修改')
    if (
      !isDeepStrictEqual(old.reconciliation, next.reconciliation) &&
      (old.status !== 'uncertain' ||
        next.status === 'uncertain' ||
        next.reconciliation?.attempt !== old.attempts)
    )
      throw Error('非法人工核实记录')
    const oldAttempts = old.attemptHistory ?? [],
      attempts = next.attemptHistory ?? []
    const starting = old.status === 'ready' && next.status === 'running'
    if (
      next.attempts !== old.attempts + (starting ? 1 : 0) ||
      attempts.length !== oldAttempts.length + (starting ? 1 : 0) ||
      attempts.length !== next.attempts
    )
      throw Error('非法尝试记录')
    for (let i = 0; i < oldAttempts.length; i++) {
      const a = oldAttempts[i]!,
        b = attempts[i]!
      if (isDeepStrictEqual(a, b)) continue
      if (
        i !== oldAttempts.length - 1 ||
        a.status !== 'running' ||
        old.status !== 'running' ||
        next.status === 'running' ||
        b.status === 'running' ||
        a.attempt !== b.attempt ||
        a.idempotencyKey !== b.idempotencyKey ||
        a.startedAt !== b.startedAt ||
        !isDeepStrictEqual(a.input, b.input) ||
        b.finishedAt === undefined
      )
        throw Error('已提交尝试记录不可修改')
    }
    if (starting) {
      const a = attempts.at(-1)!
      if (
        a.attempt !== next.attempts ||
        a.status !== 'running' ||
        a.idempotencyKey !== before.id + ':' + id
      )
        throw Error('非法领取尝试')
    }
    if (
      old.status === 'running' &&
      next.status !== 'running' &&
      attempts.at(-1)?.status === 'running'
    )
      throw Error('必须同时结束尝试记录')
  }
}
