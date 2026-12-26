import { z } from 'zod'
import type { NodeRun, WorkflowRun } from '../../../src/types.ts'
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
