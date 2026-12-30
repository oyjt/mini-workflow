import { createAnthropic } from '@ai-sdk/anthropic'
const customModels = new WeakSet<object>()
import { APICallError, type LanguageModel, type LanguageModelUsage } from 'ai'
import { z } from 'zod'
import { ExecutorFailure } from '../src/executor.ts'
import { outputTokenBudgetSchema } from '../studio/agent.ts'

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
  const apiKey = env.AI_API_KEY?.trim()
  if (!apiKey) return
  const baseURL = env.AI_BASE_URL?.trim() || 'https://api.anthropic.com/v1'
  const url = new URL(baseURL)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /\/(messages|responses|chat\/completions)\/?$/.test(url.pathname)
  )
    throw Error(
      'AI_BASE_URL 必须是合法 HTTP(S) 基础地址，不含 /messages、/responses 或 /chat/completions',
    )
  const model = createAnthropic({ baseURL, apiKey })(name)
  if (url.hostname !== 'api.anthropic.com') customModels.add(model)
  return model
}
export type ModelResolver = (id: string) => LanguageModel | undefined

/** 仅记录安全的 HTTP 状态和供应商重试标记；后者不是应用自动重试授权。 */
type ProviderFailure = { statusCode?: number; retryable?: boolean }
export function providerFailureDetail(error: unknown): ProviderFailure {
  if (!APICallError.isInstance(error)) return {}
  const statusCode = error.statusCode
  return {
    ...(typeof statusCode === 'number' &&
    Number.isInteger(statusCode) &&
    statusCode >= 100 &&
    statusCode <= 599
      ? { statusCode }
      : {}),
    ...(typeof error.isRetryable === 'boolean' ? { retryable: error.isRetryable } : {}),
  }
}

export function providerFailureMessage({
  statusCode,
  retryable,
}: ProviderFailure): string | undefined {
  if (statusCode === 401)
    return '模型服务认证失败（HTTP 401），请检查服务端 API Key 和模型连接配置。'
  if (statusCode === 403)
    return '模型服务拒绝访问（HTTP 403），请检查账户权限、模型授权及服务端配置。'
  if (statusCode === 429)
    return '模型服务触发限流或额度限制（HTTP 429），请检查服务商额度及限流，确认后手动重新运行。'
  if (statusCode && statusCode >= 500)
    return `模型服务暂时不可用（HTTP ${statusCode}），请稍后确认服务状态再手动重新运行。`
  if (retryable) return '模型服务连接暂时异常，请检查服务状态后手动重新运行。'
}

export function modelName(model: LanguageModel): string {
  return typeof model === 'string' ? model : model.modelId
}

const DEFAULT_MAX_OUTPUT_TOKENS = 32768

/** 节点 > 模型 > 全局；null / auto 明确使用 SDK/Provider 默认，不发送应用预算。 */
export function modelMaxOutputTokens(
  model: LanguageModel,
  nodeBudget?: number | null,
  env = process.env,
): number | undefined {
  try {
    const globalValue = env.AI_MAX_OUTPUT_TOKENS?.trim()
    const fallback =
      globalValue === 'auto'
        ? null
        : outputTokenBudgetSchema.parse(
            globalValue ? Number(globalValue) : DEFAULT_MAX_OUTPUT_TOKENS,
          )
    const budgets = z
      .record(z.string(), outputTokenBudgetSchema)
      .parse(JSON.parse(env.AI_MODEL_OUTPUT_TOKENS || '{}'))
    const name = modelName(model)
    const budget =
      nodeBudget !== undefined
        ? outputTokenBudgetSchema.parse(nodeBudget)
        : Object.hasOwn(budgets, name)
          ? budgets[name]
          : fallback
    return budget ?? undefined
  } catch {
    throw new ExecutorFailure(
      '输出 Token 预算配置错误，请检查节点、模型或 AI_MAX_OUTPUT_TOKENS 设置',
      { code: 'model_configuration' },
    )
  }
}

export function isCustomAnthropic(model: LanguageModel | null | undefined): boolean {
  return Boolean(model && typeof model !== 'string' && customModels.has(model))
}
export function reasoningOptions() {
  // 旧 Responses effort 不可按名直接映射，默认由供应商决定；保留 SDK structured output。
  return { providerOptions: { anthropic: {} } }
}

/** null 表示提供方未报告；不以估算量或零冒充真实用量。 */
export function measuredUsage(usage?: LanguageModelUsage) {
  return {
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
    totalTokens: usage?.totalTokens ?? null,
  }
}
