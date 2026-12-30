import { z } from 'zod'

export const MAX_ARTICLE_TEXT = 32_000
/** 明确的手动原文协议；URL 仅为用户提供的来源元数据，不用于网络访问。 */
export const manualArticleSchema = z.strictObject({
  source: z.literal('manual'),
  text: z.string().trim().min(1).max(MAX_ARTICLE_TEXT),
  title: z.string().trim().min(1).max(300).optional(),
  url: z.string().trim().min(1).max(8192).optional(),
  task: z.string().trim().min(1).max(8000).optional(),
})
export function isManualArticleInput(input: unknown) {
  return Boolean(
    input &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    'source' in input &&
    input.source === 'manual',
  )
}

/** 联网只识别实际任务及显式 URL 字段，不扫描附件、产物或其他 JSON 字段。 */
export function taskUrlCandidates(input: unknown) {
  const task =
    typeof input === 'string'
      ? input
      : input && typeof input === 'object' && 'task' in input && typeof input.task === 'string'
        ? input.task
        : input && typeof input === 'object' && 'url' in input && typeof input.url === 'string'
          ? input.url
          : ''
  const candidates: string[] = task.match(/https?:\/\/[^\s<>'"（）()\]，。；！？]+/gi) ?? []
  if (input && typeof input === 'object' && 'url' in input && typeof input.url === 'string')
    candidates.push(input.url)
  return { task, candidates }
}

/** 浏览器只检查 URL 形状，不声明 DNS/IP 安全性或执行授权。 */
export function isHttpArticleUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    )
  } catch {
    return false
  }
}

/** 前端只检查网址输入形状；服务端仍负责 DNS、IP、跳转和 SSRF。 */
export function hasArticleInput(input: unknown): boolean {
  if (manualArticleSchema.safeParse(input).success) return true
  const matches =
    typeof input === 'string' ? input.match(/https?:\/\/[^\s<>"'，。；！？]+/gi) : undefined
  const parsed = z.object({ url: z.string() }).safeParse(input)
  const raw =
    typeof input === 'string' ? (matches?.length === 1 ? matches[0] : undefined) : parsed.data?.url
  return Boolean(raw && isHttpArticleUrl(raw))
}
