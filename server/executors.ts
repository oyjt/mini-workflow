import { setTimeout as delay } from 'node:timers/promises'
import { ExecutorRegistry, ExecutorFailure } from '../src/executor.ts'
import { conditionsMatch } from '../src/router.ts'
import {
  conditionConfigSchema,
  scriptConfigSchema,
  taskConfigSchema,
  agentConfigSchema,
  verifyConfigSchema,
} from '../studio/document.ts'
import { executeAgent } from './ai.ts'
import { configuredModel, type ModelResolver } from './models.ts'
import { executeVerify } from './verify.ts'
import { inputUrl, type ReadArticle } from './webpage.ts'
import { configuredWebTools, type WebTools } from './web-tools.ts'
import type { LanguageModel } from 'ai'

/** Studio 真实 Agent 仅使用已配置模型；不开放 Shell、文件系统或外部写入。 */
export function createRegistry(
  model: LanguageModel | null | undefined = configuredModel(),
  reader: ReadArticle | undefined = undefined,
  resolveModel?: ModelResolver,
  webTools: WebTools = configuredWebTools(),
): ExecutorRegistry {
  const articleReader = reader ?? webTools.reader
  return new ExecutorRegistry()
    .register('start', ({ input }) => input)
    .register('end', ({ upstream }) => upstream)
    .register('condition', ({ config, upstream, input }) => {
      const c = conditionConfigSchema.parse(config ?? {})
      const value = c.source
        ? Object.hasOwn(upstream, c.source)
          ? (upstream[c.source] ?? null)
          : null
        : Object.keys(upstream).length === 1
          ? (Object.values(upstream)[0] ?? null)
          : input
      return { result: conditionsMatch(c.rule, value), value }
    })
    .register('task', async ({ config, input, upstream, signal }) => {
      const c = taskConfigSchema.parse(config ?? {})
      await delay(c.delayMs, undefined, { signal })
      if (c.failAttempts)
        throw new ExecutorFailure('旧模拟失败任务已停用，请编辑任务配置', { code: 'legacy_demo' })
      return c.value === undefined ? { input, upstream } : c.value
    })
    .register('script', ({ config, input, upstream }) => {
      const c = scriptConfigSchema.parse(config ?? {})
      const value =
        c.value ??
        (Object.keys(upstream).length === 1 ? (Object.values(upstream)[0] ?? null) : input)
      if (c.operation === 'identity') return value
      if (c.operation === 'count')
        return Array.isArray(value) ? value.length : typeof value === 'string' ? value.length : 0
      if (!Array.isArray(value) || !value.every((x) => typeof x === 'number'))
        throw Error('sum 需要数字数组')
      return value.reduce<number>((sum, x) => sum + (typeof x === 'number' ? x : 0), 0)
    })
    .register('read-webpage', async ({ input, signal }) => articleReader(inputUrl(input), signal))
    .register('agent', async (ctx) => {
      const config = agentConfigSchema.parse(ctx.config)
      const selected = config.model ? resolveModel?.(config.model) : model
      if (!selected)
        throw new ExecutorFailure('未配置 Agent 模型或模型不在服务端白名单', {
          code: 'model_configuration',
        })
      try {
        return await executeAgent(selected, ctx, articleReader, webTools)
      } catch (error) {
        ctx.signal.throwIfAborted()
        if (error instanceof ExecutorFailure) throw error
        // API 错误可能含有模型凭据或完整请求体，不保存原始异常。
        throw new ExecutorFailure('AI Agent 执行失败，请检查模型配置、服务状态和输入。', {
          code: 'model_error',
        })
      }
    })
    .register('verify', (ctx) => {
      const config = verifyConfigSchema.parse(ctx.config)
      const selected =
        config.mode === 'judge' ? (config.model ? resolveModel?.(config.model) : model) : undefined
      return executeVerify(ctx, selected ?? undefined)
    })
}
