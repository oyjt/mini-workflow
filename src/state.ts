import type { NodeRun, NodeStatus, RunStatus, WorkflowRun } from './types.ts'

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
  uncertain: ['running', 'cancelled'],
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
