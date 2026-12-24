import { StudioService } from './service.ts'
import { runRoutes, startRunRoute } from './routes/runs.ts'
import { bodyLimit } from 'hono/body-limit'
import { ZodError } from 'zod'
import type { WorkflowEngine } from '../src/engine.ts'
import { StudioError, type StudioStore } from './storage.ts'
import { workflowRoutes } from './routes/workflows.ts'
import { Hono } from 'hono'

/** 仅允许本地浏览器；生产与 Vite 开发代理均使用同源 API。 */
export function createApp(deps?: { store: StudioStore; engine: WorkflowEngine }) {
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
    if (error instanceof StudioError) return c.json({ error: error.message }, error.status)
    if (error instanceof ZodError || error instanceof SyntaxError || error instanceof Error)
      return c.json({ error: error.message }, 400)
    return c.json({ error: '请求失败' }, 500)
  })
  if (deps) {
    const service = new StudioService(deps.store, deps.engine)
    service.recover()
    app.route('/api/workflows', workflowRoutes(deps.store))
    app.route('/api/workflows', startRunRoute(service))
    app.route('/api/runs', runRoutes(service))
  }
  app.get('/api/health', (c) => c.json({ status: 'ok' }))
  return app
}
