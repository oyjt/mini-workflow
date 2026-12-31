import { describe, it, expect, vi } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { buildBuiltinDocument, executeAgent } from '../../server/ai.ts'
import { isPublicAddress, validatePublicAddresses, webpageUrl } from '../../server/webpage.ts'
import type { JsonValue } from '../../src/types.ts'
import { agentConfigSchema } from '../../studio/agent.ts'

describe('Tavily 与本地网页安全', () => {
  it('本地读取仍拒绝私有、保留及 Fake-IP 地址', () => {
    expect(isPublicAddress('198.18.1.83')).toBe(false)
    expect(isPublicAddress('2001:2::151')).toBe(false)
    expect(() => validatePublicAddresses(['198.18.1.83', '2001:2::151'])).toThrow(/Fake-IP/)
    for (const url of [
      'http://198.18.1.83',
      'http://[2001:2::151]',
      'http://[::ffff:127.0.0.1]',
      'http://0x7f000001',
      'http://metadata.google.internal',
      'http://x.localhost',
      'http://a.home.arpa',
      'https://a:b@example.com',
      'https://example.com:444',
    ]) {
      expect(() => webpageUrl(url)).toThrow()
    }
  })

  it('研究模板与 Reviewer 权限保持一致', () => {
    expect(agentConfigSchema.safeParse({ role: 'reviewer', allowWebSearch: true }).success).toBe(
      false,
    )
    for (const enabled of [false, true]) {
      const doc = buildBuiltinDocument('research', enabled ? '搜索公开资料' : '仅依据材料')
      expect(
        agentConfigSchema
          .parse(doc.definition.nodes.find((n) => n.id === 'facts')!.config)
          .tools.includes('webSearch'),
      ).toBe(enabled)
      expect(
        agentConfigSchema
          .parse(doc.definition.nodes.find((n) => n.id === 'risk')!.config)
          .tools.includes('webSearch'),
      ).toBe(false)
    }
  })

  it('旧权限拒绝新服务，直到用户重新授权', async () => {
    const model = new MockLanguageModelV4()
    await expect(
      executeAgent(model, {
        runId: 'run',
        nodeId: 'agent',
        attempt: 1,
        idempotencyKey: 'run:agent',
        input: '公开主题',
        upstream: {},
        config: { prompt: '联网研究', allowWebSearch: true },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/重新授权/)
    expect(model.doGenerateCalls).toHaveLength(0)
  })
})

it('手动原文在同一正式 DAG 运行，保留真实来源且绝不调用网页读取器', async () => {
  const { WorkflowEngine } = await import('../../src/engine.ts')
  const { createRegistry } = await import('../../server/executors.ts')
  const { readWorkflowArticle } = await import('../../server/webpage.ts')
  const usage = {
    inputTokens: { total: 4, noCache: 4, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 2, text: 2, reasoning: undefined },
  }
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: 'text', text: '据用户提供原文总结' }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage,
      warnings: [],
    },
  })
  let calls = 0
  const reader = async (url: string) => {
    calls++
    return { url, title: '测试正文', text: '网页正文', truncated: true }
  }
  const engine = new WorkflowEngine(createRegistry(model, reader))
  const input = {
    source: 'manual',
    title: '新闻',
    text: '这是用户提供的文章内容',
    url: 'https://www.ithome.com/1/047/749.htm',
  }
  const doc = buildBuiltinDocument('knowledge', input)
  const manual = await engine.execute(engine.createRun(doc.definition, input))
  expect(manual.status).toBe('succeeded')
  expect(manual.nodes.read?.output).toMatchObject({
    provider: 'manual',
    title: '新闻',
    text: input.text,
    url: input.url,
    truncated: false,
  })
  expect(JSON.stringify(model.doGenerateCalls[0]?.prompt)).toContain('未独立联网验证')
  expect(manual.nodes.verify?.output).toMatchObject({ passed: true })
  expect(calls).toBe(0)
  const noNetwork = buildBuiltinDocument('knowledge', '不联网，仅粘贴原文')
  const blocked = await engine.execute(
    engine.createRun(noNetwork.definition, 'https://example.com article'),
  )
  expect(blocked.nodes.read?.failure).toMatchObject({ code: 'input_error' })
  expect(calls).toBe(0)
  const signal = new AbortController().signal
  for (const value of [
    'https://example.com/article',
    '总结 https://example.com/article',
    { url: 'https://example.com/article' },
  ]) {
    expect(await readWorkflowArticle(value, reader, signal)).toMatchObject({
      provider: 'local',
      text: '网页正文',
      truncated: true,
    })
  }
  expect(calls).toBe(3)
  for (const value of [
    { source: 'manual', text: ' ' },
    { source: 'manual', text: 'x'.repeat(32001) },
    { source: 'url', url: 'https://example.com', text: '混合模式' },
    { source: 'manual', text: '正文', url: 'http://127.0.0.1' },
    { source: 'manual', text: '正文', provider: 'local' },
  ] as JsonValue[]) {
    await expect(readWorkflowArticle(value, reader, signal)).rejects.toThrow()
  }
  expect(calls).toBe(3)
})

it('本地网页安全错误不泄露原始地址或供应商异常', async () => {
  const { readWorkflowArticle, WebpageError } = await import('../../server/webpage.ts')
  const signal = new AbortController().signal
  const reader = async () => {
    throw Error('secret Authorization provider body')
  }
  await expect(
    readWorkflowArticle({ source: 'manual', text: ' ' }, reader, signal),
  ).rejects.toThrow(/正文/)
  await expect(readWorkflowArticle('https://example.com', reader, signal)).rejects.toThrow(
    /检查网络/,
  )
  await expect(readWorkflowArticle('https://example.com', reader, signal)).rejects.not.toThrow(
    /secret/,
  )
  expect(() => webpageUrl('http://198.18.2.1')).toThrow(/Fake-IP/)
  expect(() => validatePublicAddresses(['198.19.1.1'])).toThrow(WebpageError)
})

it('手动输入即使启用联网的 Agent 也不使用工具，拒绝非法手动协议', async () => {
  const model = new MockLanguageModelV4({
    provider: 'anthropic.messages',
    doGenerate: {
      content: [{ type: 'text', text: '总结' }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 2, noCache: 2, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 1, text: 1, reasoning: undefined },
      },
      warnings: [],
    },
  })
  const ctx = {
    runId: 'r',
    nodeId: 'a',
    attempt: 1,
    idempotencyKey: 'r:a',
    upstream: {},
    config: { allowReadWebpage: true, allowWebSearch: true },
    signal: new AbortController().signal,
  }
  await expect(
    executeAgent(model, { ...ctx, input: { source: 'manual', text: ' ' } }),
  ).rejects.toMatchObject({ failure: { code: 'input_error' } })
  expect(model.doGenerateCalls).toHaveLength(0)
  await executeAgent(model, { ...ctx, input: { source: 'manual', text: '原文' } })
  expect(model.doGenerateCalls[0]?.tools ?? []).toHaveLength(0)
  expect(JSON.stringify(model.doGenerateCalls[0]?.providerOptions ?? {})).not.toContain(
    'web_search',
  )
})

it('Hono 本地读取失败后补录沿用快照，只读取一次，普通手动与非读取故障入口拒绝', async () => {
  const { WorkflowEngine } = await import('../../src/engine.ts')
  const { createRegistry } = await import('../../server/executors.ts')
  const { StudioStore } = await import('../../server/storage.ts')
  const { createApp } = await import('../../server/app.ts')
  const { WebpageError } = await import('../../server/webpage.ts')
  const store = new StudioStore(':memory:')
  const reader = vi.fn(async () => {
    throw new WebpageError('DNS 查询失败', 'dns_error')
  })
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: 'text', text: '根据原文总结' }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 1, text: 1, reasoning: undefined },
      },
      warnings: [],
    },
  })
  const engine = new WorkflowEngine(createRegistry(model, reader), { store })
  const app = createApp({ store, engine, model })
  const req = (path: string, body: unknown) =>
    app.request('http://localhost' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const initial = { url: 'https://example.com/article', task: '总结文章' }
  const manual = { source: 'manual', text: '真实用户原文' }
  const doc = buildBuiltinDocument('knowledge', initial, false)
  try {
    const failed = await req('/api/runs/draft', { document: doc, input: initial })
    expect(failed.status).toBe(201)
    const id = (await failed.json()).id as string
    await vi.waitFor(() => expect(engine.getRun(id).status).toBe('failed'))
    const original = engine.getRun(id)
    expect(original.nodes.read?.failure).toMatchObject({
      code: 'tool_error',
      detail: { reason: 'dns_error' },
    })
    expect((await req('/api/runs/draft', { document: doc, input: manual })).status).toBe(400)
    expect(
      (
        await req('/api/runs/' + id + '/article-fallback', {
          ...manual,
          url: 'https://example.org/other',
        })
      ).status,
    ).toBe(400)
    const next = await req('/api/runs/' + id + '/article-fallback', manual)
    expect(next.status).toBe(201)
    const nextId = (await next.json()).id as string
    await vi.waitFor(() => expect(engine.getRun(nextId).status).toBe('succeeded'))
    expect(engine.getRun(nextId).input).toEqual({ ...manual, ...initial })
    expect(engine.getRun(nextId).definition).toEqual(original.definition)
    expect(engine.getRun(id)).toEqual(original)
    expect(reader).toHaveBeenCalledTimes(1)
    expect((await req('/api/runs/' + nextId + '/article-fallback', manual)).status).toBe(400)
  } finally {
    store.close()
  }
})
