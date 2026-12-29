import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { serve } from '@hono/node-server'
import { createServer as createViteServer } from 'vite'
import { createApp } from '../../server/app.ts'
import { configuredModel } from '../../server/models.ts'
import { createRegistry } from '../../server/executors.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { StudioStore } from '../../server/storage.ts'

test('真实 Vite dev 与 Anthropic SDK：首屏无 Node builtin 异常、提示模板回落、确认保存编辑及刷新', async ({
  page,
}) => {
  const calls: Record<string, unknown>[] = []
  const modelServer = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    calls.push(JSON.parse(Buffer.concat(chunks).toString()))
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        id: 'msg_fixture',
        type: 'message',
        role: 'assistant',
        model: 'deepseek-v4.1-flash-1214',
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              name: '无效细化',
              agents: [{ id: 'unknown', title: '不可信', prompt: '测试错误' }],
            }),
          },
        ],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 12, output_tokens: 5 },
      }),
    )
  })
  await new Promise<void>((r) => modelServer.listen(0, '127.0.0.1', r))
  const addr = modelServer.address()
  if (!addr || typeof addr === 'string') throw Error('fixture unavailable')
  const model = configuredModel({
    AI_MODEL: 'deepseek-v4.1-flash-1214',
    AI_BASE_URL: 'http://127.0.0.1:' + addr.port + '/v1',
    AI_API_KEY: 'fixture-only',
  })!
  const store = new StudioStore(':memory:')
  const app = createApp({
    store,
    engine: new WorkflowEngine(createRegistry(model), { store }),
    model,
    modelIds: ['deepseek-v4.1-flash-1214'],
  })
  let apiPort = 0
  const api = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, (info) => {
    apiPort = info.port
  })
  if (!apiPort) await new Promise<void>((r) => api.once('listening', r))
  const vite = await createViteServer({
    configFile: 'web/vite.config.ts',
    server: {
      host: '127.0.0.1',
      port: 0,
      proxy: { '/api': { target: 'http://127.0.0.1:' + apiPort, changeOrigin: false } },
    },
  })
  try {
    await vite.listen()
    const base = vite.resolvedUrls?.local[0]
    if (!base) throw Error('dev server unavailable')
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(base)
    await expect(page.getByRole('heading', { name: '开始一个任务' })).toBeVisible()
    const before = await (await page.request.get(new URL('/api/workflows', base).href)).json()
    await page.getByLabel('任务描述').fill('生成一篇关于小米汽车的微信公众号文章')
    await page.getByRole('button', { name: '生成工作流并运行' }).click()
    await expect(page.getByLabel('生成工作流预览')).toBeVisible()
    await expect(
      page.getByRole('status').filter({ hasText: '已使用原任务创建内置模板草稿' }),
    ).toBeVisible()
    await expect(page.getByLabel('生成工作流预览').getByText('事实与材料研究')).toBeVisible()
    expect(
      await (await page.request.get(new URL('/api/workflows', base).href)).json(),
    ).toHaveLength(before.length)
    if (process.env.STUDIO_SCREENSHOTS) {
      mkdirSync(process.env.STUDIO_SCREENSHOTS, { recursive: true })
      await page.screenshot({
        path: process.env.STUDIO_SCREENSHOTS + '/generation-template-fallback.png',
      })
    }
    await page.getByRole('button', { name: '保存并编辑' }).click()
    await page.waitForURL(/\/workflows\//)
    await expect(page.locator('.react-flow__node')).toHaveCount(8)
    await page.reload()
    await expect(page.locator('.react-flow__node')).toHaveCount(8)
    const after = await (await page.request.get(new URL('/api/workflows', base).href)).json()
    expect(after).toHaveLength(before.length + 1)
    const stored = after.find(
      (d: { definition: { id: string } }) => d.definition.id === page.url().split('/').at(-1),
    )
    expect(stored.definition.edges).toHaveLength(13)
    expect(JSON.stringify(stored)).not.toContain('无效细化')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.tools).toBeUndefined()
    expect(errors).toEqual([])
    if (process.env.STUDIO_SCREENSHOTS)
      await page.screenshot({ path: process.env.STUDIO_SCREENSHOTS + '/dev-editor-reloaded.png' })
  } finally {
    await vite.close()
    if ('closeAllConnections' in api) api.closeAllConnections()
    await new Promise<void>((r) => api.close(() => r()))
    modelServer.closeAllConnections()
    await new Promise<void>((r) => modelServer.close(() => r()))
    store.close()
  }
})
