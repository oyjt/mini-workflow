import { it, expect } from 'vitest'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../../server/app.ts'
import { agentConfigSchema } from '../../studio/agent.ts'
import type { WorkflowRun } from '../../src/types.ts'
import { MockLanguageModelV4 } from 'ai/test'
import { buildBuiltinDocument } from '../../server/ai.ts'
import { categorySchema } from '../../studio/templates.ts'
import { documentSchema, validateDocument } from '../../studio/document.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { StudioStore } from '../../server/storage.ts'
import { createRegistry } from '../../server/executors.ts'
import { runUsage } from '../../web/src/lib/run-metrics.ts'
const model = new MockLanguageModelV4({
  doGenerate: async (options) => {
    let text = '完成'
    if (options.responseFormat?.type === 'json') {
      const schema = options.responseFormat.schema as
        | { properties?: Record<string, unknown> }
        | undefined
      if (schema?.properties?.checks) {
        const prompt = options.prompt.at(-1)
        const part = prompt?.role === 'user' && prompt.content.find((p) => p.type === 'text')
        const criteria = part && part.type === 'text' ? JSON.parse(part.text).criteria : []
        text = JSON.stringify({
          checks: criteria.map((_: unknown, criterionId: number) => ({
            criterionId,
            passed: true,
            reason: '已完成',
            evidence: '完成',
          })),
        })
      } else
        text = JSON.stringify(
          Object.fromEntries(Object.keys(schema?.properties ?? {}).map((key) => [key, '完成'])),
        )
    }
    return {
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 2, noCache: 2, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 3, text: 3, reasoning: undefined },
      },
      warnings: [],
    }
  },
})
for (const category of categorySchema.exclude(['custom']).options)
  it('正式模板 ' + category + ' 经过合法性验证及实际 SDK 执行链', async () => {
    const store = new StudioStore(':memory:'),
      engine = new WorkflowEngine(
        createRegistry(model, async (url) => ({
          url,
          title: '完成',
          text: '完成',
          truncated: false,
        })),
        { store },
      )
    try {
      const first = buildBuiltinDocument(category),
        second = buildBuiltinDocument(category)
      expect(first.definition.id).not.toBe(second.definition.id)
      const doc = store.createDocument(first)
      expect(validateDocument(doc)).toEqual(doc)
      expect(doc.definition.nodes.every((n) => n.executor !== 'demo-agent')).toBe(true)
      const id = engine.createRun(doc.definition, { url: 'https://example.com' })
      let run = await engine.execute(id)
      if (run.status === 'waiting_approval') {
        for (const node of Object.values(run.nodes))
          if (node.status === 'waiting_approval') engine.approve(id, node.id, { approved: true })
        run = await engine.resume(id)
      }
      expect(run.status).toBe('succeeded')
      expect(runUsage(run).totalTokens).toBeGreaterThan(0)
    } finally {
      store.close()
    }
  })

it('深度研究直接运行与预览使用相同的实际联网配置，不创建用户文档', async () => {
  const store = new StudioStore(':memory:')
  const webTools = {
    status: { search: true, fetch: 'local' as const },
    reader: async (url: string) => ({ url, title: '完成', text: '完成', truncated: false }),
    search: async (query: string) => ({ provider: 'deepseek' as const, query, results: [] }),
  }
  const engine = new WorkflowEngine(createRegistry(model, undefined, undefined, webTools), {
    store,
  })
  const app = createApp({ store, engine, model, webTools: webTools.status })
  try {
    const preview = documentSchema.parse(
      await (await app.request('http://localhost/api/templates/research')).json(),
    )
    const response = await app.request('http://localhost/api/runs/template/research', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '公开主题' }),
    })
    expect(response.status).toBe(201)
    const run = (await response.json()) as WorkflowRun
    const config = (definition: typeof run.definition) =>
      agentConfigSchema.parse(definition.nodes.find((node) => node.id === 'facts')?.config)
    expect(config(preview.definition).allowWebSearch).toBe(true)
    expect(config(run.definition)).toEqual(config(preview.definition))
    expect(store.listDocuments()).toHaveLength(0)
    for (let i = 0; i < 200 && engine.getRun(run.id).status === 'running'; i++) await delay(10)
    expect(engine.getRun(run.id).status).toBe('waiting_approval')
  } finally {
    store.close()
  }
})
