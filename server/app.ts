import { ExecutorFailure } from '../src/executor.ts'
import { StudioService } from './service.ts'
import { runRoutes, startRunRoute } from './routes/runs.ts'
import { bodyLimit } from 'hono/body-limit'
import { ZodError } from 'zod'
import type { WorkflowEngine } from '../src/engine.ts'
import { StudioError, type StudioStore } from './storage.ts'
import { workflowRoutes } from './routes/workflows.ts'
import { generateWorkflow, generationSchema, buildBuiltinDocument } from './ai.ts'
import type { LanguageModel } from 'ai'
import { Hono } from 'hono'
import {
  categorySchema,
  categoryLabels,
  categoryExamples,
  workflowTemplate,
} from '../studio/templates.ts'
import { listLocalSkills } from './local-skills.ts'
import {
  configuredModel,
  configuredNativeFetch,
  canRequestNativeSearch,
  defaultNativeSearch,
  modelMaxOutputTokens,
} from './models.ts'

/** 仅允许本地浏览器；生产与 Vite 开发代理均使用同源 API。 */
export function createApp(deps?: {
  store: StudioStore
  engine: WorkflowEngine
  model?: LanguageModel | null
  modelIds?: string[]
}) {
  const app = new Hono()
  app.use('/api/*', async (c, next) => {
    const host = c.req.header('host') ?? new URL(c.req.url).host
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host))
      return c.json({ error: '不允许的 Host' }, 403)
    const origin = c.req.header('origin')
    if (origin && origin !== 'http://' + host) return c.json({ error: '不允许的 Origin' }, 403)
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) &&
      !c.req.header('content-type')?.startsWith('application/json')
    )
      return c.json({ error: '需要 JSON 请求' }, 415)
    return next()
  })
  app.use(
    '/api/*',
    bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json({ error: '请求过大' }, 413) }),
  )
  app.onError((error, c) => {
    if (error instanceof ExecutorFailure)
      return c.json({ error: error.message, ...error.failure }, 400)
    if (error instanceof StudioError) return c.json({ error: error.message }, error.status)
    // 未知异常可能包含原始请求、供应商响应或服务端配置，禁止直接返回。
    if (error instanceof ZodError || error instanceof SyntaxError)
      return c.json({ error: '输入或配置格式不合法，请检查请求字段', code: 'input_error' }, 400)
    if (error instanceof Error)
      return c.json({ error: '请求未完成，请检查工作流配置、输入和当前运行状态' }, 400)
    return c.json({ error: '请求失败' }, 500)
  })
  if (deps) {
    const model = deps.model === undefined ? configuredModel() : deps.model
    const searchEnabled = defaultNativeSearch(model)
    const remote = configuredNativeFetch(model)
    const service = new StudioService(deps.store, deps.engine, Boolean(model))
    app.get('/api/ai/status', (c) =>
      c.json({
        configured: Boolean(model),
        models: model ? (deps.modelIds ?? []) : [],
        outputBudgets: model
          ? (deps.modelIds ?? []).map((id) => ({
              model: id,
              maxOutputTokens: modelMaxOutputTokens(id) ?? null,
            }))
          : [],
        skills: listLocalSkills(),
        webTools: {
          search: canRequestNativeSearch(model),
          fetch: 'local',
          nativeFetch: canRequestNativeSearch(model) ? 'documented' : 'unavailable',
        },
      }),
    )
    app.get('/api/templates', (c) =>
      c.json(
        Object.entries(categoryExamples).map(([id, description]) => {
          const category = categorySchema.exclude(['custom']).parse(id)
          const template = workflowTemplate(category, searchEnabled)
          return {
            id: category,
            title: categoryLabels[category],
            description:
              category === 'research' && searchEnabled
                ? '联网搜索公开证据，多视角研究并综合报告。'
                : description,
            nodeCount: template.nodes.length,
          }
        }),
      ),
    )
    app.get('/api/templates/:category', (c) =>
      c.json(
        buildBuiltinDocument(
          categorySchema.exclude(['custom']).parse(c.req.param('category')),
          searchEnabled,
        ),
      ),
    )
    app.post('/api/workflows/generate', async (c) => {
      const parsed = generationSchema.safeParse(await c.req.json().catch(() => null))
      if (!parsed.success)
        return c.json({ error: '工作流描述或类别不合法，请检查输入', code: 'input_error' }, 400)
      const { prompt, category } = parsed.data
      if (!model)
        return c.json({ error: '请先在服务端配置 AI 模型', code: 'model_configuration' }, 400)
      try {
        const draft = await generateWorkflow(
          model,
          prompt,
          c.req.raw.signal,
          category,
          searchEnabled,
        )
        c.header('X-Workflow-Generation', draft.source)
        return c.json(draft.document)
      } catch (error) {
        const failure =
          error instanceof ExecutorFailure
            ? error
            : new ExecutorFailure('模型服务调用失败，请检查服务端配置和服务状态', {
                code: 'model_error',
              })
        return c.json({ error: failure.message + '。未保存任何工作流。', ...failure.failure }, 422)
      }
    })
    service.recover()
    app.route('/api/workflows', workflowRoutes(deps.store))
    app.route('/api/workflows', startRunRoute(service))
    app.route('/api/runs', runRoutes(service, searchEnabled, remote))
  }
  app.get('/api/health', (c) => c.json({ status: 'ok' }))
  return app
}
