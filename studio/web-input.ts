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
