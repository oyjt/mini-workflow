import { afterEach, expect, it, vi } from 'vitest'
import { publicTask, tavilySearch, tavilyExtract } from '../../server/tavily.ts'
import { executeAgent, buildBuiltinDocument } from '../../server/ai.ts'
import { createApp } from '../../server/app.ts'
import { createRegistry } from '../../server/executors.ts'
import { StudioStore } from '../../server/storage.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { isTavilyArticleFailure } from '../../web/src/lib/run-metrics.ts'
import { MockLanguageModelV4 } from 'ai/test'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})
const url = 'https://example.com/article'

it('固定端点、Key 仅服务端、摘要不等于正文、仅提取实际授权 URL', async () => {
  vi.stubEnv('TAVILY_API_KEY', 'fixture-key-not-real')
  const request = vi.fn(async (target: string, init: RequestInit) => {
    expect(init.redirect).toBe('error')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer fixture-key-not-real' })
    if (target === 'https://api.tavily.com/search')
      return Response.json({
        results: [
          { url, title: '标题', content: '线索' },
          { url: 'http://127.0.0.1', content: '内网' },
        ],
        usage: { credits: 1 },
      })
    expect(target).toBe('https://api.tavily.com/extract')
    expect(JSON.parse(String(init.body))).toMatchObject({ urls: [url] })
    return Response.json({
      results: [
        { url, raw_content: '正文'.repeat(2100) },
        { url: 'https://other.example/unrequested', raw_content: '未知' },
      ],
      failed_results: [],
      usage: { credits: 2 },
    })
  })
  vi.stubGlobal('fetch', request)
  const signal = new AbortController().signal
  const onRequest = vi.fn()
  expect(await tavilySearch('公开主题', signal, onRequest)).toEqual({
    results: [{ url, title: '标题', summary: '线索' }],
    credits: 1,
  })
  const result = await tavilyExtract([url], signal, onRequest)
  expect(result.results).toEqual([{ url, excerpt: '正文'.repeat(2000), shortened: true }])
  expect(result.failed).toEqual([])
  expect(result.credits).toBe(2)
  expect(request).toHaveBeenCalledTimes(2)
  expect(onRequest).toHaveBeenCalledTimes(2)
})

it('免密请求、限流、缺失/失败回执、未授权 URL、取消及超时均明确失败', async () => {
  vi.stubEnv('TAVILY_API_KEY', '')
  const signal = new AbortController().signal
  const request = vi.fn(async (_target: string, init: RequestInit) => {
    expect(init.headers).toMatchObject({ 'X-Tavily-Access-Mode': 'keyless' })
    expect(init.headers).not.toHaveProperty('Authorization')
    return new Response('{}', { status: 429 })
  })
  vi.stubGlobal('fetch', request)
  await expect(tavilySearch('公开主题', signal)).rejects.toThrow(/限流/)
  request.mockResolvedValueOnce(Response.json({ results: [] }))
  await expect(tavilySearch('公开主题', signal)).rejects.toThrow(/未返回可用/)
  request.mockResolvedValueOnce(
    Response.json({ results: [{ url, raw_content: '正文' }], failed_results: [{ url }] }),
  )
  expect(await tavilyExtract([url], signal)).toEqual({ results: [], failed: [url], credits: null })
  for (const invalid of [
    'http://198.18.1.83',
    'http://127.0.0.1',
    'https://a:b@example.com',
    'https://example.com?token=secret',
  ])
    await expect(tavilyExtract([invalid], signal)).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(3)
  expect(() => publicTask('分析 api_key=example')).toThrow(/凭据/)
  expect(() =>
    publicTask('https://example.com?a=1 https://example.com?a=2 https://example.com?a=3'),
  ).toThrow(/两个/)
  const onRequest = vi.fn()
  const abort = new AbortController()
  abort.abort()
  await expect(tavilySearch('主题', abort.signal, onRequest)).rejects.toMatchObject({
    name: 'AbortError',
  })
  const timeout = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValue(AbortSignal.abort(new DOMException('timeout', 'TimeoutError')))
  try {
    await expect(tavilySearch('主题', signal, onRequest)).rejects.toThrow(/超时/)
    expect(onRequest).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledTimes(3)
  } finally {
    timeout.mockRestore()
  }
})

it('真实 SDK Agent 不把模型文本 URL、私有附件或历史模型权限交给 Tavily', async () => {
  const request = vi.fn(async () => Response.json({ results: [{ url, content: '搜索线索' }] }))
  vi.stubGlobal('fetch', request)
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: 'text', text: '模型构造 https://fake.example/source' }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 5, text: 5, reasoning: undefined },
      },
      warnings: [],
    },
  })
  const base = {
    runId: 'r',
    nodeId: 'n',
    attempt: 1,
    idempotencyKey: 'r:n',
    input: '公开主题',
    upstream: {},
    signal: new AbortController().signal,
  }
  const result = await executeAgent(model, {
    ...base,
    config: { tools: ['webSearch'], webProvider: 'tavily' },
  })
  expect(result.evidence).toMatchObject([{ url, status: 'unverified', summary: '搜索线索' }])
  expect(JSON.stringify(result.evidence)).not.toContain('fake.example')
  expect(model.doGenerateCalls[0]?.tools ?? []).toHaveLength(0)
  await expect(executeAgent(model, { ...base, config: { tools: ['webSearch'] } })).rejects.toThrow(
    /重新授权/,
  )
  await expect(
    executeAgent(model, {
      ...base,
      input: { task: '公开主题', attachments: [{ name: 'private.txt', text: '机密内容' }] },
      config: { tools: ['webSearch'], webProvider: 'tavily' },
    }),
  ).rejects.toThrow(/附件/)
  await executeAgent(model, { ...base, config: {} })
  expect(request).toHaveBeenCalledTimes(1)
})

it('真实草稿运行只计已尝试的 Tavily 请求；无网址或预检拒绝不显示原文降级', async () => {
  const store = new StudioStore(':memory:')
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      throw Error('本例不应调用模型')
    },
  })
  const engine = new WorkflowEngine(createRegistry(model), { store })
  const app = createApp({ store, engine, model })
  const doc = buildBuiltinDocument('knowledge', false, url, true)
  const fetchMock = vi.fn(async (_target: string) => Response.json({ results: [] }))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('TAVILY_API_KEY', '')
  const start = async (input: string) => {
    const response = await app.request('http://localhost/api/runs/draft', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ document: doc, input }),
    })
    expect(response.status).toBe(201)
    const { id } = await response.json()
    await vi.waitFor(() => expect(engine.getRun(id).status).toBe('failed'))
    return engine.getRun(id)
  }
  try {
    const missing = await start('公开主题但没有提供网址')
    expect(missing.nodes.read?.failure).toMatchObject({
      code: 'input_error',
      detail: { network: { extractRequests: 0, searchRequests: 0 }, toolResults: [] },
    })
    expect(isTavilyArticleFailure(missing)).toBe(false)
    for (const input of ['http://127.0.0.1', url + '?token=secret']) {
      const run = await start(input)
      expect(run.nodes.read?.failure?.detail).toMatchObject({
        network: { extractRequests: 0, searchRequests: 0 },
      })
      expect(isTavilyArticleFailure(run)).toBe(false)
    }
    expect(fetchMock).not.toHaveBeenCalled()
    for (const response of [
      () => Response.json({ results: [], failed_results: [{ url }] }),
      () => new Response('{}', { status: 429 }),
      () => {
        throw Error('连接失败')
      },
    ]) {
      fetchMock.mockImplementationOnce(async () => response())
      const run = await start(url)
      expect(run.nodes.read?.failure).toMatchObject({
        code: 'tool_error',
        detail: {
          network: { extractRequests: 1 },
          toolResults: expect.arrayContaining([
            expect.objectContaining({ id: 'tavily-failure', status: 'failed' }),
          ]),
        },
      })
      expect(isTavilyArticleFailure(run)).toBe(true)
    }
    fetchMock.mockResolvedValueOnce(
      Response.json({
        results: [{ url, raw_content: '一份正文' }],
        failed_results: [{ url: 'https://example.com/second' }],
      }),
    )
    const partial = await start(url + ' https://example.com/second')
    expect(partial.nodes.read?.failure?.detail).toMatchObject({ network: { extractRequests: 1 } })
    expect(isTavilyArticleFailure(partial)).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(model.doGenerateCalls).toHaveLength(0)
  } finally {
    store.close()
  }
})
