import { setTimeout as delay } from 'node:timers/promises'
import { ExecutorRegistry } from '../src/executor.ts'
import { conditionsMatch } from '../src/router.ts'
import { RetryableError } from '../src/retry.ts'
import {
  agentConfigSchema,
  conditionConfigSchema,
  scriptConfigSchema,
  taskConfigSchema,
} from '../studio/document.ts'
import type { JsonValue } from '../src/types.ts'

/** 只支持显式 JSON 引用，不执行用户输入的代码。 */
export function renderPrompt(
  template: string,
  input: JsonValue,
  upstream: Readonly<Record<string, JsonValue>>,
): string {
  return template.replace(
    /\{\{\s*(input|upstream\.([A-Za-z][A-Za-z0-9_-]*))\s*\}\}/g,
    (_match: string, full: string, id: string | undefined) => {
      const value =
        full === 'input' ? input : id && Object.hasOwn(upstream, id) ? upstream[id] : null
      return typeof value === 'string' ? value : JSON.stringify(value ?? null)
    },
  )
}
/** Studio 默认执行器无 Shell、文件系统或模型调用权限。 */
export function createRegistry(): ExecutorRegistry {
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
    .register('task', async ({ config, input, upstream, signal, attempt }) => {
      const c = taskConfigSchema.parse(config ?? {})
      await delay(c.delayMs, undefined, { signal })
      if (attempt <= c.failAttempts) throw new RetryableError('配置的模拟失败')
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
    .register('agent', async ({ config, input, upstream, signal }) => {
      const c = agentConfigSchema.parse(config ?? {})
      await delay(c.delayMs, undefined, { signal })
      return {
        simulated: true,
        prompt: renderPrompt(c.prompt, input, upstream),
        ok: !c.simulateFailure,
        artifact: '模拟 Agent 产物',
      }
    })
}
