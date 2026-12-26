import { StudioStore } from './storage.ts'
import { WorkflowEngine } from '../src/engine.ts'
import { createRegistry } from './executors.ts'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { configuredModel, configuredModelIds } from './models.ts'
import { createApp } from './app.ts'
import { configuredWebTools } from './web-tools.ts'

const store = new StudioStore(process.env.STUDIO_DB ?? '.studio/workflows-v06.sqlite')
const model = configuredModel()
const webTools = configuredWebTools()
const engine = new WorkflowEngine(
  createRegistry(model, undefined, (id) => configuredModel(process.env, id), webTools),
  { store },
)
const app = createApp({
  store,
  engine,
  model,
  modelIds: configuredModelIds(),
  webTools: webTools.status,
})
app.get('/api/*', (c) => c.json({ error: '接口不存在' }, 404))
app.use('/assets/*', serveStatic({ root: './web/dist' }))
app.get('*', serveStatic({ path: './web/dist/index.html' }))
serve(
  { fetch: app.fetch, hostname: '127.0.0.1', port: Number(process.env.PORT ?? 3210) },
  (info) => {
    console.log('Workflow Studio: http://127.0.0.1:' + info.port)
  },
)
