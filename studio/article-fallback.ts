import { z } from 'zod'
import type { WorkflowRun } from '../src/types.ts'
import { requiresArticleInput } from './agent.ts'
import { hasAttachments } from './tool-input.ts'
import { isHttpArticleUrl, isManualArticleInput, taskUrlCandidates } from './web-input.ts'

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

// 只有真实读取故障允许补录；缺网址、无效配置、权限拒绝和手动原文失败不属于读取故障。
const localFailure = z.object({
  tool: z.literal('read-webpage'),
  reason: z.enum([
    'fake_ip',
    'dns_error',
    'timeout',
    'unsupported_content',
    'empty_body',
    'request_error',
    'too_large',
    'redirect_limit',
  ]),
})

export function articleFallbackKind(run: WorkflowRun): 'tavily' | 'local' | null {
  if (run.status !== 'failed' || isManualArticleInput(run.input) || hasAttachments(run.input))
    return null
  const { candidates } = taskUrlCandidates(run.input)
  if (!candidates.length || !candidates.every(isHttpArticleUrl)) return null
  if (isTavilyArticleFailure(run)) return 'tavily'
  for (const definition of run.definition.nodes) {
    const node = run.nodes[definition.id]
    if (!node || node.status !== 'failed' || node.failure?.code !== 'tool_error') continue
    if (definition.executor !== 'read-webpage' && definition.executor !== 'agent') continue
    const { candidates: actual } = taskUrlCandidates(node.input?.input ?? run.input)
    if (
      actual.length &&
      actual.every(isHttpArticleUrl) &&
      localFailure.safeParse(node.failure.detail).success
    )
      return 'local'
  }
  return null
}

/** 补录沿用失败任务的明确来源和要求；不会扫描正文或产物中的链接。 */
export function articleFallbackContext(run: WorkflowRun) {
  const { task, candidates } = taskUrlCandidates(run.input)
  const explicit = z.object({ url: z.string() }).safeParse(run.input).data?.url.trim()
  const url = explicit && isHttpArticleUrl(explicit) ? explicit : candidates.find(isHttpArticleUrl)
  return { url, task: task.trim() === url ? '' : task.trim() }
}
