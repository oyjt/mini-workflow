import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { LanguageModel, LanguageModelUsage } from 'ai'

/** 只允许服务端登记的模型 ID，所有模型共用可信 Provider 配置。 */
export function configuredModelIds(env = process.env): string[] {
  const name = env.AI_MODEL?.trim()
  if (!name) return []
  return [
    ...new Set([
      name,
      ...(env.AI_MODEL_OPTIONS ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ]),
  ]
}
export function configuredModel(env = process.env, requested?: string): LanguageModel | undefined {
  const ids = configuredModelIds(env)
  const name = requested ?? ids[0]
  if (!name || !ids.includes(name)) return
  const baseURL = env.AI_BASE_URL?.trim()
  if (!baseURL) return env.AI_GATEWAY_API_KEY ? name : undefined
  const url = new URL(baseURL)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw Error('AI_BASE_URL 必须是合法 HTTP(S) 基础地址')
  return createOpenAICompatible({
    name: 'mini-workflow',
    baseURL,
    apiKey: env.AI_API_KEY || undefined,
    supportsStructuredOutputs: env.AI_STRUCTURED_OUTPUTS !== 'false',
  })(name)
}
export type ModelResolver = (id: string) => LanguageModel | undefined

export function modelName(model: LanguageModel): string {
  return typeof model === 'string' ? model : model.modelId
}

/** 推理模型会先消耗思考 token，预算过小会只返回推理而无正文。 */
export function modelMaxOutputTokens(): number {
  const tokens = Number(process.env.AI_MAX_OUTPUT_TOKENS)
  return Number.isInteger(tokens) && tokens > 0 ? tokens : 12_000
}

/** 仅当前 OpenAI Compatible 连接支持透传扩展参数，不等于服务商一定支持搜索。 */
export function canRequestNativeSearch(model?: LanguageModel | null): boolean {
  return Boolean(model && typeof model !== 'string' && model.provider === 'mini-workflow.chat')
}

/** 深度研究仅对已知 DeepSeek V4/Flash 系列默认启用；其他兼容模型可由节点显式开启。 */
export function defaultNativeSearch(model?: LanguageModel | null): boolean {
  if (!model || !canRequestNativeSearch(model)) return false
  return /(?:^|\/)deepseek-(?:v4(?:[.-]|$)|flash(?:-|$))/i.test(modelName(model))
}

/** 仅在本次节点明确启用时透传联网参数，不影响生成、Judge、Reviewer 等普通调用。 */
export function reasoningOptions(enableSearch = false) {
  const reasoningEffort = process.env.AI_REASONING_EFFORT?.trim()
  return reasoningEffort || enableSearch
    ? {
        providerOptions: {
          miniWorkflow: {
            ...(reasoningEffort ? { reasoningEffort } : {}),
            ...(enableSearch ? { enable_search: true, include_tool_usage: true } : {}),
          },
        },
      }
    : {}
}

/** null 表示提供方未报告；不以估算量或零冒充真实用量。 */
export function measuredUsage(usage?: LanguageModelUsage) {
  return {
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
    totalTokens: usage?.totalTokens ?? null,
  }
}
