import type { NodeRun, NodeStatus, RunStatus, WorkflowRun, ExecutionInput } from './types.ts'

const nodeTransitions: Record<NodeStatus, readonly NodeStatus[]> = {
  pending: ['ready', 'skipped', 'cancelled'],
  ready: ['running', 'waiting_approval', 'skipped', 'cancelled'],
  running: ['succeeded', 'failed', 'retry_wait', 'uncertain', 'cancelled'],
  waiting_approval: ['succeeded', 'failed', 'cancelled'],
  retry_wait: ['ready', 'cancelled'],
  uncertain: ['succeeded', 'failed', 'ready', 'cancelled'],
  succeeded: [],
  failed: [],
  skipped: [],
  cancelled: [],
}

const runTransitions: Record<RunStatus, readonly RunStatus[]> = {
  pending: ['running', 'paused', 'cancelled'],
  running: ['succeeded', 'failed', 'waiting_approval', 'paused', 'uncertain', 'cancelled'],
  waiting_approval: ['running', 'paused', 'cancelled'],
  paused: ['running', 'cancelled'],
  uncertain: ['running', 'paused', 'cancelled'],
  succeeded: [],
  failed: [],
  cancelled: [],
}

/** 终态不会自动回到可执行状态；人工核实、审批和重试等待均不是终态。 */
export function isTerminal(status: NodeStatus): boolean {
  return nodeTransitions[status].length === 0
}

export function isRunTerminal(status: RunStatus): boolean {
  return runTransitions[status].length === 0
}

/** 纯函数：非法迁移立即失败，不修改旧记录。 */
export function transitionNode(node: NodeRun, status: NodeStatus): NodeRun {
  if (!nodeTransitions[node.status].includes(status)) {
    throw Error('非法节点状态转换：' + node.status + ' → ' + status)
  }
  return { ...node, status }
}

export function transitionRun(run: WorkflowRun, status: RunStatus): WorkflowRun {
  if (!runTransitions[run.status].includes(status)) {
    throw Error('非法工作流状态转换：' + run.status + ' → ' + status)
  }
  return { ...run, status }
}

/** 状态 running 与 attempt 记录必须在同一次领取事务中提交。 */
export function beginAttempt(
  node: NodeRun,
  runId: string,
  now = Date.now(),
  input?: ExecutionInput,
): NodeRun {
  const attempt = node.attempts + 1
  const result = {
    ...transitionNode(node, 'running'),
    attempts: attempt,
    ...(input ? { input } : {}),
    attemptHistory: [
      ...(node.attemptHistory ?? []),
      {
        attempt,
        idempotencyKey: runId + ':' + node.id,
        status: 'running' as const,
        startedAt: now,
        ...(input ? { input } : {}),
      },
    ],
  }
  delete result.error
  delete result.failure
  delete result.nextAttemptAt
  return result
}

/** 一次提交只能结束当前正在运行的 attempt，保留历次尝试。 */
export function finishAttempt(
  node: NodeRun,
  attempt: number,
  status: Exclude<import('./types.ts').AttemptStatus, 'running'>,
  error?: string,
  now = Date.now(),
  failure?: import('./types.ts').NodeFailure,
): NodeRun {
  if (node.status !== 'running' || node.attempts !== attempt) throw Error('节点尝试不匹配')
  const history = node.attemptHistory ?? []
  if (history.at(-1)?.status !== 'running' || history.at(-1)?.attempt !== attempt)
    throw Error('尝试记录不匹配')
  return {
    ...node,
    attemptHistory: history.map((a) =>
      a.attempt === attempt
        ? {
            ...a,
            status,
            finishedAt: now,
            ...(error ? { error } : {}),
            ...(failure ? { failure } : {}),
          }
        : a,
    ),
  }
}
