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

/** 前端只检查网址输入形状；服务端仍负责 DNS、IP、跳转和 SSRF。 */
export function hasArticleInput(input: unknown): boolean {
  if (manualArticleSchema.safeParse(input).success) return true
  const matches =
    typeof input === 'string' ? input.match(/https?:\/\/[^\s<>"'，。；！？]+/gi) : undefined
  const parsed = z.object({ url: z.string() }).safeParse(input)
  const raw =
    typeof input === 'string' ? (matches?.length === 1 ? matches[0] : undefined) : parsed.data?.url
  if (!raw) return false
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
