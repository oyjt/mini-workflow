import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp } from './app.ts'

const app = createApp()
app.get('/api/*', (c) => c.json({ error: '接口不存在' }, 404))
app.use('/assets/*', serveStatic({ root: './web/dist' }))
app.get('*', serveStatic({ path: './web/dist/index.html' }))
serve(
  { fetch: app.fetch, hostname: '127.0.0.1', port: Number(process.env.PORT ?? 3210) },
  (info) => {
    console.log('Workflow Studio: http://127.0.0.1:' + info.port)
  },
)
