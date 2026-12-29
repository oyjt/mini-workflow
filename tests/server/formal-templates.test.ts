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
import { finalArtifacts } from '../../web/src/lib/run-view.ts'
import { runUsage } from '../../web/src/lib/run-metrics.ts'
const model = new MockLanguageModelV4({
  provider: 'anthropic.messages',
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
    expect(config(preview.definition).tools.includes('webSearch')).toBe(false)
    expect(config(run.definition)).toEqual(config(preview.definition))
    expect(store.listDocuments()).toHaveLength(0)
    for (let i = 0; i < 200 && engine.getRun(run.id).status === 'running'; i++) await delay(10)
    expect(engine.getRun(run.id).status).toBe('waiting_approval')
  } finally {
    store.close()
  }
})

for (const category of categorySchema.exclude(['custom']).options)
  it('正式模板合法、真实 SDK 链路、任务约束、验收及单次预算：' + category, async () => {
    const store = new StudioStore(':memory:')
    let reads = 0
    const engine = new WorkflowEngine(
      createRegistry(model, async (url) => {
        reads++
        return { url, title: '原文标题', text: '证据'.repeat(1000), truncated: false }
      }),
      { store },
    )
    const first = buildBuiltinDocument(
      category,
      false,
      category === 'knowledge' ? { source: 'manual', text: '原文' } : undefined,
    )
    expect(first.definition.id).not.toBe(buildBuiltinDocument(category).definition.id)
    const doc = store.createDocument(first)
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
      expect(validateDocument(doc)).toEqual(doc)
      expect(doc.definition.nodes.every((node) => node.executor !== 'demo-agent')).toBe(true)
      const offset = model.doGenerateCalls.length
      const id = engine.createRun(doc.definition, input)
      let run = await engine.execute(id)
      if (run.status === 'waiting_approval') {
        for (const node of Object.values(run.nodes))
          if (node.status === 'waiting_approval') engine.approve(id, node.id, { approved: true })
        run = await engine.resume(id)
      }
      expect(run.status).toBe('succeeded')
      expect(run.definition).toEqual(doc.definition)
      const calls = model.doGenerateCalls.slice(offset)
      expect(calls).toHaveLength(
        doc.definition.nodes.filter((node) => node.executor === 'agent').length +
          (category === 'knowledge' ? 0 : 1),
      )
      expect(calls.every((call) => call.maxOutputTokens === 32768)).toBe(true)
      expect(calls.every((call) => JSON.stringify(call.prompt).includes('TASK-CONSTRAINT'))).toBe(
        true,
      )
      expect(runUsage(run).totalTokens).toBe(calls.length * 5)
      expect(run.nodes.verify?.output).toMatchObject({ passed: true })
      if (category === 'software')
        expect(finalArtifacts(run).primary.map((item) => item.nodeId)).toEqual(['testing'])
      if (category === 'content')
        expect(finalArtifacts(run).primary.map((item) => item.nodeId)).toEqual(['revision'])
      if (category === 'review') {
        expect(JSON.stringify(calls.at(-1)?.prompt).match(/TASK-CONSTRAINT/g)).toHaveLength(1)
        expect(run.nodes.report?.output).toMatchObject({
          structured: {
            severity: expect.any(String),
            location: expect.any(String),
            evidence: expect.any(String),
            recommendation: expect.any(String),
          },
        })
      }
      if (category === 'knowledge') {
        const prompt = JSON.stringify(calls[0]?.prompt)
        expect(prompt).toContain('用户提供原文，未独立联网验证')
        expect(prompt.match(/实际原文/g)).toHaveLength(1500)
        expect(reads).toBe(0)
      } else
        expect(calls.some((call) => JSON.stringify(call.prompt).includes('上下文证据'))).toBe(true)
    } finally {
      store.close()
    }
  })

it('内容生产独立审稿后实际生成修订稿，Judge 与 End 只消费最终稿及验收记录', async () => {
  const doc = buildBuiltinDocument('content')
  expect(doc.definition.nodes.filter((n) => n.executor === 'agent')).toHaveLength(4)
  expect(doc.definition.edges).toContainEqual({ from: 'draft', to: 'revision' })
  expect(doc.definition.edges).toContainEqual({ from: 'reviewer', to: 'revision' })
  expect(doc.definition.nodes.find((n) => n.id === 'verify')?.config).toMatchObject({
    source: 'revision',
  })
  const mock = new MockLanguageModelV4({
    doGenerate: async (options) => {
      const prompt = JSON.stringify(options.prompt)
      const schema =
        options.responseFormat?.type === 'json'
          ? (options.responseFormat.schema as { properties?: Record<string, unknown> })
          : undefined
      const part = options.prompt.at(-1)
      const user = part?.role === 'user' && part.content.find((p) => p.type === 'text')
      const text = schema?.properties?.checks
        ? JSON.stringify({
            checks: JSON.parse(user && user.type === 'text' ? user.text : '{}').criteria.map(
              (_: unknown, criterionId: number) => ({
                criterionId,
                passed: true,
                reason: '修订稿已完成',
                evidence: '最终修订版',
              }),
            ),
          })
        : prompt.includes('修订与润色')
          ? '最终修订版：补充依赖证据'
          : prompt.includes('独立编辑审查') || prompt.includes('审查文本结构')
            ? '审稿意见：补充依赖证据'
            : prompt.includes('按提纲')
              ? '初稿：DAG'
              : '文章提纲'
      if (text.startsWith('最终修订版')) {
        expect(prompt).toContain('初稿：DAG')
        expect(prompt).toContain('审稿意见：补充依赖证据')
      }
      if (schema?.properties?.checks) {
        expect(prompt).toContain('最终修订版')
        expect(prompt).not.toContain('初稿：DAG')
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
  const engine = new WorkflowEngine(createRegistry(mock))
  const run = await engine.execute(engine.createRun(doc.definition, '撰写 DAG 短文'))
  expect(run.status).toBe('succeeded')
  expect(run.nodes.draft?.output).toMatchObject({ text: '初稿：DAG' })
  expect(run.nodes.revision?.output).toMatchObject({ text: '最终修订版：补充依赖证据' })
  expect(run.nodes.end?.output).toMatchObject({
    revision: { text: '最终修订版：补充依赖证据' },
    verify: { passed: true },
  })
  expect(run.nodes.end?.output).not.toHaveProperty('draft')
  expect(mock.doGenerateCalls).toHaveLength(5)
})
