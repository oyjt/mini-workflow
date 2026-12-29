import { z } from 'zod'
import type { WorkflowRun } from '../src/types.ts'
import { verifyConfigSchema } from './agent.ts'

const token = z.int().nonnegative().nullable()
export const usageSchema = z.object({ inputTokens: token, outputTokens: token, totalTokens: token })
export type Usage = z.infer<typeof usageSchema>
export function reportUsage(value: unknown): Usage | undefined {
  if (value && typeof value === 'object' && 'usage' in value)
    return usageSchema.safeParse(value.usage).data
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
        detail.modelCalled === false
      )
        continue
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
