import type { z } from 'zod'
import type {
  conditionSchema,
  edgeSchema,
  joinRuleSchema,
  nodeSchema,
  retrySchema,
  workflowSchema,
} from './schema.ts'

/** 可持久化值；执行器不能存储函数、undefined 或运行时句柄。 */
export type JsonValue = z.infer<ReturnType<typeof z.json>>
export type Condition = z.infer<typeof conditionSchema>
export type JoinRule = z.infer<typeof joinRuleSchema>
export type RetryPolicy = z.input<typeof retrySchema>
export type NodeDefinition = z.input<typeof nodeSchema>
export type EdgeDefinition = z.input<typeof edgeSchema>
export type WorkflowDefinition = z.input<typeof workflowSchema>
export type ParsedNode = z.output<typeof nodeSchema>
export type ParsedWorkflow = z.output<typeof workflowSchema>

export type NodeStatus =
  | 'pending'
  | 'ready'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'skipped'
  | 'waiting_approval'
  | 'retry_wait'
  | 'uncertain'
  | 'cancelled'

export type RunStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'waiting_approval'
  | 'paused'
  | 'uncertain'
  | 'cancelled'

export interface ApprovalDecision {
  approved: boolean
  output?: JsonValue
}
export interface StoredApproval extends ApprovalDecision {
  decidedAt: number
}

export type AttemptStatus = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'uncertain'

/** 执行器的业务失败诊断，不改变 Core 状态机。 */
export interface NodeFailure {
  code: string
  detail?: JsonValue
}

export interface NodeAttempt {
  attempt: number
  idempotencyKey: string
  status: AttemptStatus
  startedAt: number
  finishedAt?: number
  input?: ExecutionInput
  error?: string
  failure?: NodeFailure
}

export interface WorkflowEvent {
  id: number
  runId: string
  type:
    | 'run_created'
    | 'run_status'
    | 'node_status'
    | 'attempt_started'
    | 'attempt_finished'
    | 'approval_decided'
    | 'pause_requested'
    | 'cancel_requested'
    | 'reconciled'
    | 'route_selected'
    | 'node_log'
  nodeId?: string
  time: number
  detail: JsonValue
}

export type ReconciliationDecision =
  | { action: 'succeeded'; output: JsonValue; reason: string }
  | { action: 'failed'; error: string; reason: string }
  | { action: 'retry'; reason: string }
export type StoredReconciliation = ReconciliationDecision & { attempt: number; decidedAt: number }

export interface NodeRun {
  id: string
  status: NodeStatus
  attempts: number
  input?: ExecutionInput
  output?: JsonValue
  error?: string
  failure?: NodeFailure
  approval?: StoredApproval
  attemptHistory?: NodeAttempt[]
  nextAttemptAt?: number
  reconciliation?: StoredReconciliation
}

export interface ReworkLineage {
  parentId: string
  rootId: string
  round: number
  target: string
  feedback: string
  reused: string[]
  automatic: boolean
}
export interface WorkflowRun {
  id: string
  status: RunStatus
  definition: ParsedWorkflow
  input: JsonValue
  /** 可选的不可变运行元数据；Core 不解释客户端展示内容。 */
  metadata?: JsonValue
  rework?: ReworkLineage
  nodes: Record<string, NodeRun>
  maxConcurrency: number
  createdAt: number
  updatedAt: number
  pauseRequested?: boolean
  cancelRequested?: boolean
}

export interface ExecutionInput {
  input: JsonValue
  upstream: Record<string, JsonValue>
  config: JsonValue
}

export interface ExecutorContext {
  runId: string
  nodeId: string
  attempt: number
  /** 同一节点的所有重试共享稳定键；外部系统仍须真正实现幂等。 */
  idempotencyKey: string
  input: JsonValue
  upstream: Readonly<Record<string, JsonValue>>
  /** 已持久化成功执行的直接上游；人工核实的产物不属于执行回执。 */
  executedUpstream?: readonly string[]
  config: JsonValue
  signal: AbortSignal
}

export type NodeExecutor = (context: ExecutorContext) => JsonValue | Promise<JsonValue>
