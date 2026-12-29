import { createOpenAI } from '@ai-sdk/openai'
import { extractorFetch, registerExtractorModel } from './responses-extractor.ts'
import type { LanguageModel, LanguageModelUsage } from 'ai'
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
  const baseURL = env.AI_BASE_URL?.trim() || 'https://api.openai.com/v1'
  const url = new URL(baseURL)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname.endsWith('/responses')
  )
    throw Error('AI_BASE_URL 必须是合法 HTTP(S) 基础地址，不含 /responses')
  const custom = url.hostname !== 'api.openai.com'
  const model = createOpenAI({
    baseURL,
    apiKey,
    ...(custom ? { fetch: extractorFetch } : {}),
  }).responses(name)
  if (custom) registerExtractorModel(model)
  return model
}
export type ModelResolver = (id: string) => LanguageModel | undefined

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

/** Responses transport 可声明 SDK 原生工具，真实支持仍须根据运行结果判断。 */
export function canRequestNativeSearch(model?: LanguageModel | null): boolean {
  return Boolean(model && typeof model !== 'string' && model.provider === 'openai.responses')
}
/** 仅用户任务需要或手动授权时启用；不猜测模型名能力。 */
export function defaultNativeSearch(_model?: LanguageModel | null): boolean {
  return false
}
/** 使用 Responses 的正式参数；不保存提供方会话。 */
export function reasoningOptions() {
  const reasoningEffort = process.env.AI_REASONING_EFFORT?.trim()
  return {
    providerOptions: {
      openai: {
        store: false,
        ...(reasoningEffort ? { reasoningEffort, forceReasoning: true } : {}),
      },
    },
  }
}

/** null 表示提供方未报告；不以估算量或零冒充真实用量。 */
export function measuredUsage(usage?: LanguageModelUsage) {
  return {
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
    totalTokens: usage?.totalTokens ?? null,
  }
}
