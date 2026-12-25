// 仅供浏览器测试：通过真实 AI SDK 执行，模型及网页内容由可复现的测试数据提供。
import { MockLanguageModelV4 } from 'ai/test'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp } from '../../server/app.ts'
import { createRegistry } from '../../server/executors.ts'
import { StudioStore } from '../../server/storage.ts'
import { WorkflowEngine } from '../../src/engine.ts'

const plan = {
  name: '知识收集 AI 生成测试',
  nodes: [
    { id: 'start', type: 'start', title: '开始', prompt: '' },
    { id: 'read', type: 'read-webpage', title: '阅读正文', prompt: '' },
    { id: 'summary', type: 'agent', title: '知识总结', prompt: '总结正文' },
    { id: 'end', type: 'end', title: '结束', prompt: '' },
  ],
  edges: [
    { from: 'start', to: 'read' },
    { from: 'read', to: 'summary' },
    { from: 'summary', to: 'end' },
  ],
}
const model = new MockLanguageModelV4({
  doGenerate: async (options) => ({
    content: [
      {
        type: 'text',
        text:
          options.responseFormat?.type === 'json'
            ? JSON.stringify(plan)
            : '示例文章总结：DAG 节点在依赖满足时运行。',
      },
    ],
    finishReason: { unified: 'stop', raw: 'stop' },
    usage: {
      inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 3, text: 3, reasoning: undefined },
    },
    warnings: [],
  }),
})
const store = new StudioStore(process.env.STUDIO_DB ?? ':memory:')
const engine = new WorkflowEngine(
  createRegistry(model, async (url) => ({
    url,
    title: '文章',
    text: 'DAG 依赖驱动调度',
    truncated: false,
  })),
  { store },
)
const app = createApp({ store, engine, model })
app.get('/api/*', (c) => c.json({ error: '接口不存在' }, 404))
app.use('/assets/*', serveStatic({ root: './web/dist' }))
app.get('*', serveStatic({ path: './web/dist/index.html' }))
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: Number(process.env.PORT ?? 3217) })
