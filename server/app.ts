import { Hono } from 'hono'

/** 仅允许本地浏览器；生产与 Vite 开发代理均使用同源 API。 */
export function createApp() {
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
  app.get('/api/health', (c) => c.json({ status: 'ok' }))
  return app
}
