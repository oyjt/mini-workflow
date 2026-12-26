import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { describe, it, expect } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { buildBuiltinDocument, executeAgent } from '../../server/ai.ts'
import { configuredWebTools, createDeepSeekWebTools } from '../../server/web-tools.ts'
import { isPublicAddress, validatePublicAddresses, webpageUrl } from '../../server/webpage.ts'
import { agentConfigSchema } from '../../studio/agent.ts'

const ithome = 'https://www.ithome.com/1/047/749.htm'
const record = (url: string) => ({
  url,
  title: '新闻',
  snippet: '简介',
  summary: '摘要',
  date: null,
})
const usage = {
  inputTokens: { total: 4, noCache: 4, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 3, text: 3, reasoning: undefined },
}
const call = (toolName: string, toolCallId: string, input: object) => ({
  content: [{ type: 'tool-call' as const, toolName, toolCallId, input: JSON.stringify(input) }],
  finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' },
  usage,
  warnings: [],
})
const answer = {
  content: [{ type: 'text' as const, text: '根据实际来源完成研究。' }],
  finishReason: { unified: 'stop' as const, raw: 'stop' },
  usage,
  warnings: [],
}
async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  return JSON.parse(Buffer.concat(chunks).toString())
}
async function mockServer() {
  const calls: { path: string; body: unknown; authorization?: string }[] = []
  const server = createServer(async (req, response) => {
    const body = await readBody(req)
    calls.push({ path: req.url!, body, authorization: req.headers.authorization })
    if (body.query === 'redirect') {
      response.writeHead(307, { location: 'http://127.0.0.1/private' })
      response.end()
      return
    }
    if (body.query === 'slow') return
    response.setHeader('Content-Type', 'application/json')
    if (body.query === 'malformed') response.end(JSON.stringify({ invalid: true }))
    else if (body.query === 'rate-limit') {
      response.statusCode = 429
      response.end(JSON.stringify({ error: 'secret-key-should-not-leak' }))
    } else if (body.query === 'large')
      response.end(
        JSON.stringify({
          type: 'text',
          results: [{ ...record(ithome), summary: 'a'.repeat(1_001_000) }],
        }),
      )
    else if (req.url === '/v1/tools/search') {
      response.end(
        JSON.stringify({
          type: 'text',
          results: [
            record(ithome),
            record(ithome + '#fragment'),
            record('http://127.0.0.1'),
            record('https://service.local/'),
          ],
        }),
      )
    } else response.end(JSON.stringify({ title: 'IT 新闻', content: 'a'.repeat(33_000) }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const transport: typeof fetch = (url, init) => {
    expect(String(url)).toMatch(/^https:\/\/api\.deepseek\.com\/v1\/tools\/(search|fetch)$/)
    return fetch(origin + new URL(String(url)).pathname, init)
  }
  return {
    calls,
    transport,
    close: async () => {
      server.closeAllConnections()
      server.close()
      await once(server, 'close')
    },
  }
}

describe('独立 DeepSeek 联网工具', () => {
  it('真实 HTTP 测试：固定端点、精简输出、Fake-IP 不直连、严格验证、取消与拒绝重定向', async () => {
    const mock = await mockServer()
    const client = createDeepSeekWebTools('test-secret', mock.transport, async () => [
      '198.18.1.83',
      '2001:2::151',
    ])
    const signal = new AbortController().signal
    try {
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
        await expect(client.fetch(url, signal)).rejects.toThrow()
      }
      expect(mock.calls).toHaveLength(0)
      const result = await client.search('公开主题', signal)
      expect(result.results.map((r) => r.url)).toEqual([ithome])
      expect(mock.calls[0]).toEqual({
        path: '/v1/tools/search',
        authorization: 'Bearer test-secret',
        body: { type: 'text', query: '公开主题', count: 5, need_content: false },
      })
      const article = await client.fetch(ithome, signal)
      expect(article).toMatchObject({
        url: ithome,
        provider: 'deepseek',
        title: 'IT 新闻',
        truncated: true,
      })
      expect(article.text).toHaveLength(32000)
      expect(mock.calls[1]?.body).toEqual({ url: ithome })
      const blocked = createDeepSeekWebTools('test-secret', mock.transport, async () => [
        '198.18.1.83',
        '10.0.0.1',
      ])
      await expect(blocked.fetch(ithome, signal)).rejects.toThrow(/内网/)
      expect(mock.calls).toHaveLength(2)
      await expect(client.search('malformed', signal)).rejects.toThrow(/格式异常/)
      await expect(client.search('rate-limit', signal)).rejects.toThrow(/HTTP 429/)
      await expect(client.search('large', signal)).rejects.toThrow(/1 MB/)
      await expect(client.search('redirect', signal)).rejects.toThrow(/连接失败/)
      expect(mock.calls.every((c) => c.path !== '/private')).toBe(true)
      const cancelled = new AbortController()
      const slow = client.search('slow', cancelled.signal)
      const timer = setTimeout(() => cancelled.abort(), 40)
      try {
        await expect(slow).rejects.toThrow(/abort/i)
      } finally {
        clearTimeout(timer)
      }
      const abortDns = new AbortController()
      const waiting = createDeepSeekWebTools(
        'test-secret',
        mock.transport,
        () => new Promise(() => {}),
      )
      const pending = waiting.fetch(ithome, abortDns.signal)
      abortDns.abort()
      await expect(pending).rejects.toThrow(/abort/i)
    } finally {
      await mock.close()
    }
  })

  it('通过已安装 AI SDK ToolLoopAgent 真实工具循环，执行结果和拒绝均可观察', async () => {
    const mock = await mockServer()
    const client = createDeepSeekWebTools('test-secret', mock.transport, async () => [
      '198.18.1.83',
    ])
    const webTools = {
      status: { search: true, fetch: 'deepseek' as const },
      reader: client.fetch,
      search: client.search,
    }
    const model = new MockLanguageModelV4({
      doGenerate: [
        call('web_fetch', 'unauthorized', { url: 'https://example.com' }),
        call('web_search', 'search', { query: '公开主题' }),
        call('web_fetch', 'fetch', { url: ithome }),
        call('web_fetch', 'duplicate', { url: ithome }),
        answer,
      ],
    })
    try {
      const result = await executeAgent(
        model,
        {
          runId: 'run',
          nodeId: 'agent',
          attempt: 1,
          idempotencyKey: 'run:agent',
          input: '研究主题',
          upstream: {},
          config: { prompt: '搜索并研究', allowWebSearch: true, maxSteps: 5 },
          signal: new AbortController().signal,
        },
        client.fetch,
        webTools,
      )
      expect(result.toolResults).toMatchObject([
        { name: 'web_fetch', status: 'failed', error: '仅可读取本节点搜索结果中的网址' },
        {
          name: 'web_search',
          status: 'succeeded',
          output: { provider: 'deepseek', results: [{ url: ithome }] },
        },
        { name: 'web_fetch', status: 'succeeded', output: { provider: 'deepseek', url: ithome } },
        { name: 'web_fetch', status: 'succeeded' },
      ])
      expect(mock.calls).toHaveLength(2)
      expect(JSON.stringify(result)).not.toContain('test-secret')
    } finally {
      await mock.close()
    }
  })

  it('默认无远程联网；显式配置和研究模板权限与实际可用性一致', () => {
    expect(configuredWebTools({}).status).toEqual({ search: false, fetch: 'local' })
    expect(configuredWebTools({ AI_API_KEY: 'model-only' }).status.search).toBe(false)
    expect(configuredWebTools({ DEEPSEEK_WEB_API_KEY: 'key' }).status).toEqual({
      search: true,
      fetch: 'local',
    })
    expect(() => configuredWebTools({ AI_WEB_FETCH_PROVIDER: 'deepseek' })).toThrow(
      /DEEPSEEK_WEB_API_KEY/,
    )
    expect(agentConfigSchema.safeParse({ role: 'reviewer', allowWebSearch: true }).success).toBe(
      false,
    )
    for (const configured of [false, true]) {
      const doc = buildBuiltinDocument('research', configured)
      expect(
        agentConfigSchema.parse(doc.definition.nodes.find((n) => n.id === 'facts')!.config)
          .allowWebSearch,
      ).toBe(configured)
      expect(
        agentConfigSchema.parse(doc.definition.nodes.find((n) => n.id === 'risk')!.config)
          .allowWebSearch,
      ).toBe(false)
    }
  })
})
