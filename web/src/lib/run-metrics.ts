import { z } from 'zod'
import { compileGraph } from '../../../src/graph.ts'
import { requiresArticleInput } from '../../../studio/agent.ts'
import { hasAttachments } from '../../../studio/tool-input.ts'
import {
  isHttpArticleUrl,
  isManualArticleInput,
  taskUrlCandidates,
} from '../../../studio/web-input.ts'
import type { NodeFailure, NodeRun, WorkflowRun } from '../../../src/types.ts'
export { reportUsage, runUsage, type Usage } from '../../../studio/run-usage.ts'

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
const failureLabels: Record<string, string> = {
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
export function nodeDuration(node: NodeRun): number | null {
  const ended = (node.attemptHistory ?? []).filter((a) => a.finishedAt !== undefined)
  return ended.length
    ? ended.reduce((sum, a) => sum + Math.max(0, a.finishedAt! - a.startedAt), 0)
    : null
}

const toolFailureDetail = z.object({
  network: z.object({ provider: z.literal('tavily'), extractRequests: z.int().positive() }),
  toolResults: z.array(z.unknown()),
})
const fatalFetch = z.object({
  id: z.literal('tavily-failure'),
  name: z.literal('web_fetch'),
  status: z.literal('failed'),
})

/** 单个来源提取失败后仍可能继续执行，仅匹配服务端记录的终止错误。 */
export function isTavilyArticleFailure(run: WorkflowRun): boolean {
  const read = run.nodes.read
  if (run.status !== 'failed' || read?.status !== 'failed' || read.failure?.code !== 'tool_error')
    return false

  const node = run.definition.nodes.find((node) => node.id === 'read')
  if (node?.executor !== 'agent' || !requiresArticleInput(node)) return false

  // 旧记录可能在缺少网址时误计一次提取；仅复核冻结的实际任务，不改写回执或重新联网。
  const input = read.input ? read.input.input : run.input
  const { candidates } = taskUrlCandidates(input)
  if (
    isManualArticleInput(input) ||
    hasAttachments(input) ||
    !candidates.length ||
    !candidates.every(isHttpArticleUrl)
  )
    return false
  const detail = toolFailureDetail.safeParse(read.failure.detail).data
  return detail?.toolResults.some((tool) => fatalFetch.safeParse(tool).success) ?? false
}

/** 只读取冻结定义和节点权威状态，不按普通数据的形状推断验收。 */
export function verificationSummary(run: WorkflowRun) {
  const incoming = new Map<string, string[]>()
  for (const edge of run.definition.edges)
    incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), edge.from])
  // 路由未激活的 skipped 节点，与由于失败/取消导致的阻断区分。
  // 权威 skipped 状态且所有前驱已成功或已确认未激活，才能排除该分支。
  const inactive = new Set<string>()
  const graph = compileGraph(run.definition)
  for (const id of graph.order) {
    const parents = incoming.get(id) ?? []
    if (
      run.nodes[id]?.status === 'skipped' &&
      parents.length &&
      parents.every((parent) => run.nodes[parent]?.status === 'succeeded' || inactive.has(parent))
    )
      inactive.add(id)
  }
  const definitions = run.definition.nodes.filter((node) => node.executor === 'verify')
  const skipped = definitions.filter((node) => inactive.has(node.id)).length
  const eligible = definitions.filter((node) => !inactive.has(node.id))
  let passed = 0,
    rejected = 0,
    abnormal = 0,
    pending = 0,
    running = 0
  for (const definition of eligible) {
    const node = run.nodes[definition.id]
    if (!node) {
      pending++
      continue
    }
    const report = verificationSchema.safeParse(node.output ?? node.failure?.detail).data
    if (
      node.status === 'succeeded' &&
      report?.passed &&
      report.checks.length &&
      report.checks.every((check) => check.passed)
    )
      passed++
    else if (node.status === 'failed' && node.failure?.code === 'acceptance_failed') rejected++
    else if (['failed', 'uncertain', 'succeeded'].includes(node.status)) abnormal++
    else if (['running', 'retry_wait'].includes(node.status)) running++
    else if (!['skipped', 'cancelled'].includes(node.status)) pending++
  }
  const total = eligible.length
  const label = !definitions.length
    ? '未配置验收'
    : run.status === 'cancelled' || run.cancelRequested
      ? '验收已取消'
      : rejected
        ? '验收未通过'
        : abnormal
          ? '验收执行异常'
          : total > 0 && passed === total
            ? '验收通过'
            : running || (passed > 0 && pending > 0)
              ? '验收中'
              : pending
                ? '待验收'
                : total === 0 && skipped > 0
                  ? '验收已跳过'
                  : '未验收'
  return { label, passed, total, skipped, rejected, abnormal, pending, running }
}
