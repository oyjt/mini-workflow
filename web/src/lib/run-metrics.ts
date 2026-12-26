import { z } from 'zod'
import type { NodeFailure, NodeRun, WorkflowRun } from '../../../src/types.ts'
import { verifyConfigSchema } from '../../../studio/agent.ts'

const token = z.int().nonnegative().nullable()
export const usageSchema = z.object({ inputTokens: token, outputTokens: token, totalTokens: token })
export type Usage = z.infer<typeof usageSchema>
export const verificationSchema = z.object({
  mode: z.enum(['assert', 'judge']),
  passed: z.boolean(),
  checks: z.array(
    z.object({
      criterion: z.string(),
      passed: z.boolean(),
      reason: z.string(),
      evidence: z.string(),
    }),
  ),
})
export const failureLabels: Record<string, string> = {
  acceptance_failed: '验收未通过',
  invalid_output: '模型输出错误',
  model_error: '模型调用故障',
  model_configuration: '模型配置错误',
  input_error: '输入或变量错误',
  legacy_demo: '旧演示已停用',
  tool_configuration: '工具配置错误',
  tool_error: '工具执行失败',
  timeout: '节点超时',
  cancelled: '执行已取消',
}
export function failureLabel(failure?: NodeFailure) {
  if (!failure) return '执行失败'
  if (z.object({ finishReason: z.literal('length') }).safeParse(failure.detail).success)
    return '输出长度限制'
  return failureLabels[failure.code] ?? '执行失败'
}
export function failureAdvice(failure?: NodeFailure) {
  if (!failure) return ''
  const budget = z
    .object({ finishReason: z.literal('length'), maxOutputTokens: z.int().nullable().optional() })
    .safeParse(failure.detail).data
  if (budget)
    return (
      '请拆分任务或调整节点/模型输出 Token 预算；当前预算：' +
      (budget.maxOutputTokens?.toLocaleString() ?? 'Provider 默认或未知') +
      '。'
    )
  const advice: Record<string, string> = {
    model_configuration: '请检查服务端模型 ID、白名单与输出预算设置。',
    model_error: '请检查服务端模型连接和服务状态，确认后手动重新运行。',
    invalid_output: '请检查结构化输出支持、字段配置与提示词。',
    input_error: '请检查任务输入、直接上游和字段绑定配置。',
    acceptance_failed: '请依据逐项验收报告改进产物。',
    timeout: '请检查节点超时配置；非幂等调用结果需人工核实。',
    cancelled: '取消后的不确定结果需人工核实，不会自动重放。',
    tool_configuration: '请检查模型工具授权和兼容能力。',
    tool_error: '请检查工具输入、权限或网络连接。',
  }
  return advice[failure.code] ?? ''
}
export function reportUsage(value: unknown): Usage | undefined {
  if (value && typeof value === 'object' && 'usage' in value)
    return usageSchema.safeParse(value.usage).data
}
export function nodeDuration(node: NodeRun): number | null {
  const ended = (node.attemptHistory ?? []).filter((a) => a.finishedAt !== undefined)
  return ended.length
    ? ended.reduce((sum, a) => sum + Math.max(0, a.finishedAt! - a.startedAt), 0)
    : null
}
export function runUsage(run: WorkflowRun) {
  const usages: Usage[] = []
  let missing = 0
  let knownPartial = false
  for (const def of run.definition.nodes) {
    const config =
      def.executor === 'verify' ? verifyConfigSchema.safeParse(def.config).data : undefined
    if (def.executor !== 'agent' && config?.mode !== 'judge') continue
    const node = run.nodes[def.id]
    if (!node?.attempts) continue
    // Filter by actual AI nodes; never add copied usages from End or other passthrough nodes.
    for (const attempt of node.attemptHistory ?? []) {
      if (attempt.status === 'running') continue
      const usage =
        attempt.status === 'succeeded' && attempt.attempt === node.attempts
          ? reportUsage(node.output)
          : reportUsage(attempt.failure?.detail)
      const detail = attempt.failure?.detail
      if (
        detail &&
        typeof detail === 'object' &&
        !Array.isArray(detail) &&
        detail.usagePartial === true
      )
        knownPartial = true
      if (usage) usages.push(usage)
      else missing++
    }
  }
  const sum = (key: keyof Usage) => {
    const reported = usages.flatMap((u) => (u[key] === null ? [] : [u[key]]))
    return reported.length ? reported.reduce((a, b) => a + b, 0) : null
  }
  return {
    inputTokens: sum('inputTokens'),
    outputTokens: sum('outputTokens'),
    totalTokens: sum('totalTokens'),
    partial:
      knownPartial || missing > 0 || usages.some((u) => Object.values(u).some((v) => v === null)),
    attempts: usages.length + missing,
  }
}
