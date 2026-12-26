import { it, expect } from 'vitest'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../../server/app.ts'
import { agentConfigSchema } from '../../studio/agent.ts'
import type { JsonValue, WorkflowRun } from '../../src/types.ts'
import { MockLanguageModelV4 } from 'ai/test'
import { buildBuiltinDocument } from '../../server/ai.ts'
import { categorySchema } from '../../studio/templates.ts'
import { documentSchema, validateDocument } from '../../studio/document.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { StudioStore } from '../../server/storage.ts'
import { createRegistry } from '../../server/executors.ts'
import { runUsage } from '../../web/src/lib/run-metrics.ts'
const model = new MockLanguageModelV4({
  provider: 'mini-workflow.chat',
  modelId: 'deepseek-v4.1-flash-1214',
  doGenerate: async (options) => {
    const longText = '完成' + '上下文证据'.repeat(1000)
    let text = longText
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
          Object.fromEntries(Object.keys(schema?.properties ?? {}).map((key) => [key, longText])),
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
  const engine = new WorkflowEngine(createRegistry(model), { store })
  const app = createApp({ store, engine, model })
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

for (const category of categorySchema.exclude(['custom']).options)
  it('上下文优化保持六模板 DAG、任务约束、验收证据及 32768 预算：' + category, async () => {
    const store = new StudioStore(':memory:')
    const engine = new WorkflowEngine(
      createRegistry(model, async (url) => ({
        url,
        title: '原文标题',
        text: '证据'.repeat(1000),
        truncated: false,
      })),
      { store },
    )
    const doc = buildBuiltinDocument(category)
    const before = structuredClone(doc)
    for (const node of before.definition.nodes)
      if (node.executor === 'agent')
        node.config = { ...agentConfigSchema.parse(node.config), bindings: [] }
    const input: JsonValue =
      category === 'knowledge'
        ? {
            source: 'manual',
            title: '原文标题',
            url: 'https://example.com',
            text: '实际原文'.repeat(1500),
            task: 'TASK-CONSTRAINT 证据核查',
          }
        : { task: 'TASK-CONSTRAINT 证据核查', constraints: '仅依据实际输入' }
    try {
      const execute = async (definition: typeof doc.definition) => {
        const start = model.doGenerateCalls.length
        const id = engine.createRun(definition, input)
        let run = await engine.execute(id)
        if (run.status === 'waiting_approval') {
          for (const node of Object.values(run.nodes))
            if (node.status === 'waiting_approval') engine.approve(id, node.id, { approved: true })
          run = await engine.resume(id)
        }
        expect(run.status).toBe('succeeded')
        const calls = model.doGenerateCalls.slice(start)
        // SDK 实际请求 prompt 序列化字符数（非 Token 或成本）。
        const chars = calls.reduce((total, call) => total + JSON.stringify(call.prompt).length, 0)
        expect(calls.every((call) => call.maxOutputTokens === 32768)).toBe(true)
        expect(calls.every((call) => JSON.stringify(call.prompt).includes('TASK-CONSTRAINT'))).toBe(
          true,
        )
        expect(runUsage(run).totalTokens).toBe(calls.length * 5)
        expect(run.nodes.verify?.output).toMatchObject({ passed: true })
        return { chars, calls, run }
      }
      expect(validateDocument(doc)).toEqual(doc)
      expect(doc.definition.edges).toEqual(before.definition.edges)
      const baseline = await execute(before.definition)
      const optimized = await execute(doc.definition)
      expect(optimized.calls).toHaveLength(baseline.calls.length)
      expect(optimized.chars).toBeLessThan(baseline.chars)
      expect(optimized.run.definition).toEqual(doc.definition)
      expect(baseline.run.definition).toEqual(before.definition)
      expect(
        optimized.calls.some((call) => JSON.stringify(call.prompt).includes('上下文证据')) ||
          category === 'knowledge',
      ).toBe(true)
      if (category === 'knowledge') {
        const prompt = JSON.stringify(optimized.calls[0]?.prompt)
        expect(prompt).toContain('用户提供原文，未独立联网验证')
        expect(prompt.match(/实际原文/g)).toHaveLength(1500)
      }
      console.info(
        `P0-D ${category}: ${baseline.chars} -> ${optimized.chars} prompt JS 字符；${optimized.calls.length} SDK 调用`,
      )
    } finally {
      store.close()
    }
  })
