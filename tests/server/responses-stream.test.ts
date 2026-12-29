import { it, expect } from 'vitest'
import { streamText } from 'ai'
import { createServer } from 'node:http'
import { configuredModel, reasoningOptions } from '../../server/models.ts'

it('真实 SDK Responses SSE：两段文本、完成用量及主动取消', async () => {
  let closed = false
  const bodies: Record<string, unknown>[] = []
  const fixture = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
    bodies.push(body)
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    const emit = (event: object) => res.write('data: ' + JSON.stringify(event) + '\n\n')
    emit({
      type: 'response.created',
      response: { id: 'resp_stream', created_at: 1, model: 'fixture-model' },
    })
    emit({
      type: 'response.output_item.added',
      output_index: 0,
      item: { type: 'message', id: 'msg_stream' },
    })
    emit({
      type: 'response.output_text.delta',
      item_id: 'msg_stream',
      output_index: 0,
      content_index: 0,
      delta: '第一段',
    })
    if (JSON.stringify(body.input).includes('取消')) {
      res.on('close', () => {
        closed = true
      })
      return
    }
    emit({
      type: 'response.output_text.delta',
      item_id: 'msg_stream',
      output_index: 0,
      content_index: 0,
      delta: '第二段',
    })
    emit({
      type: 'response.output_item.done',
      output_index: 0,
      item: { type: 'message', id: 'msg_stream' },
    })
    emit({
      type: 'response.completed',
      response: { usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 } },
    })
    res.end()
  })
  await new Promise<void>((resolve) => fixture.listen(0, '127.0.0.1', resolve))
  try {
    const address = fixture.address()
    if (!address || typeof address === 'string') throw Error('fixture')
    const model = configuredModel({
      AI_MODEL: 'fixture-model',
      AI_BASE_URL: 'http://127.0.0.1:' + address.port + '/v1',
      AI_API_KEY: 'fixture-key',
    })!
    const result = streamText({ model, prompt: '流式文字', maxRetries: 0, ...reasoningOptions() })
    const deltas: string[] = []
    for await (const part of result.textStream) deltas.push(part)
    expect(deltas).toEqual(['第一段', '第二段'])
    expect(await result.totalUsage).toMatchObject({
      inputTokens: 5,
      outputTokens: 3,
      totalTokens: 8,
    })
    expect(bodies[0]).toMatchObject({ stream: true, store: false })
    const controller = new AbortController()
    const cancelled = streamText({
      model,
      prompt: '取消',
      maxRetries: 0,
      abortSignal: controller.signal,
      ...reasoningOptions(),
    })
    try {
      for await (const part of cancelled.textStream) {
        expect(part).toBe('第一段')
        controller.abort()
      }
    } catch {}
    expect(controller.signal.aborted).toBe(true)
    for (let i = 0; i < 30 && !closed; i++) await new Promise((r) => setTimeout(r, 10))
    expect(closed).toBe(true)
  } finally {
    fixture.closeAllConnections()
    await new Promise<void>((resolve) => fixture.close(() => resolve()))
  }
})

it('真实官方工具 SSE 协议返回搜索来源与远程代码执行输出', async () => {
  const { openai } = await import('@ai-sdk/openai')
  const requestBodies: Record<string, unknown>[] = []
  const fixture = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    requestBodies.push(JSON.parse(Buffer.concat(chunks).toString()))
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const events = [
      {
        type: 'response.created',
        response: { id: 'resp_tools', created_at: 1, model: 'fixture-model' },
      },
      {
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'web_search_call', id: 'ws', status: 'in_progress' },
      },
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: {
          type: 'web_search_call',
          id: 'ws',
          status: 'completed',
          action: {
            type: 'search',
            query: '公开资料',
            sources: [{ type: 'url', url: 'https://example.com/source' }],
          },
        },
      },
      {
        type: 'response.output_item.added',
        output_index: 1,
        item: {
          type: 'code_interpreter_call',
          id: 'ci',
          container_id: 'fixture',
          code: null,
          outputs: null,
          status: 'in_progress',
        },
      },
      {
        type: 'response.code_interpreter_call_code.delta',
        item_id: 'ci',
        output_index: 1,
        delta: 'print(2+3)',
      },
      {
        type: 'response.code_interpreter_call_code.done',
        item_id: 'ci',
        output_index: 1,
        code: 'print(2+3)',
      },
      {
        type: 'response.output_item.done',
        output_index: 1,
        item: {
          type: 'code_interpreter_call',
          id: 'ci',
          container_id: 'fixture',
          code: 'print(2+3)',
          outputs: [{ type: 'logs', logs: '5' }],
        },
      },
      { type: 'response.output_item.added', output_index: 2, item: { type: 'message', id: 'msg' } },
      { type: 'response.output_text.delta', item_id: 'msg', output_index: 2, delta: '结果5' },
      { type: 'response.output_item.done', output_index: 2, item: { type: 'message', id: 'msg' } },
      {
        type: 'response.completed',
        response: { usage: { input_tokens: 5, output_tokens: 4, total_tokens: 9 } },
      },
    ]
    res.end(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''))
  })
  await new Promise<void>((resolve) => fixture.listen(0, '127.0.0.1', resolve))
  try {
    const addr = fixture.address()
    if (!addr || typeof addr === 'string') throw Error('fixture')
    const model = configuredModel({
      AI_MODEL: 'fixture-model',
      AI_BASE_URL: 'http://127.0.0.1:' + addr.port + '/v1',
      AI_API_KEY: 'fixture-key',
    })!
    const result = streamText({
      model,
      prompt: '公开研究和计算',
      maxRetries: 0,
      tools: {
        web_search: openai.tools.webSearch({}),
        code_interpreter: openai.tools.codeInterpreter({
          container: { networkPolicy: { type: 'disabled' } },
        }),
      },
      ...reasoningOptions(),
    })
    await result.consumeStream()
    expect(await result.text).toBe('结果5')
    expect(await result.sources).toMatchObject([
      { sourceType: 'url', url: 'https://example.com/source' },
    ])
    expect(await result.toolResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          toolName: 'code_interpreter',
          output: { outputs: [{ type: 'logs', logs: '5' }] },
        }),
        expect.objectContaining({ toolName: 'web_search' }),
      ]),
    )
    expect(requestBodies[0]).toMatchObject({
      tools: [
        { type: 'web_search' },
        {
          type: 'code_interpreter',
          container: { type: 'auto', network_policy: { type: 'disabled' } },
        },
      ],
    })
  } finally {
    fixture.closeAllConnections()
    await new Promise<void>((resolve) => fixture.close(() => resolve()))
  }
})

it('百炼公开 web_extractor Item/SSE 合同：真实 SDK fetch 扩展捕获并保留独立摘录，不伪造 Function', async () => {
  const { openai } = await import('@ai-sdk/openai')
  const { extractorScope, withExtractor } = await import('../../server/responses-extractor.ts')
  const bodies: Record<string, unknown>[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString())
    bodies.push(body)
    const label = JSON.stringify(body.input).includes('甲') ? '甲' : '乙'
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const events = [
      {
        type: 'response.created',
        response: { id: 'resp_extractor', created_at: 1, model: 'fixture-model' },
      },
      {
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'web_search_call', id: 'ws', status: 'in_progress' },
      },
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: {
          type: 'web_search_call',
          id: 'ws',
          status: 'completed',
          action: {
            type: 'search',
            sources: [{ type: 'url', url: 'https://example.com/' + (label === '甲' ? 'a' : 'b') }],
          },
        },
      },
      {
        type: 'response.output_item.added',
        output_index: 1,
        item: { type: 'web_extractor_call', status: 'in_progress' },
      },
      {
        type: 'response.output_item.done',
        output_index: 1,
        item: {
          type: 'web_extractor_call',
          status: 'completed',
          goal: '提取资料',
          output: label + '的实际摘录',
          urls: ['https://example.com/' + (label === '甲' ? 'a' : 'b')],
        },
      },
      { type: 'response.output_item.added', output_index: 2, item: { type: 'message', id: 'msg' } },
      {
        type: 'response.output_text.delta',
        item_id: 'msg',
        output_index: 2,
        delta: label + '结果',
      },
      { type: 'response.output_item.done', output_index: 2, item: { type: 'message', id: 'msg' } },
      {
        type: 'response.completed',
        response: {
          usage: { input_tokens: 2, output_tokens: 3, total_tokens: 5 },
          tool_usage: { web_search: { num_requests: 4 }, web_extractor: { num_requests: 3 } },
          output: [
            { type: 'web_search_call', id: 'ws', status: 'completed', action: { type: 'search' } },
            {
              type: 'web_extractor_call',
              status: 'completed',
              goal: '提取资料',
              output: label + '的实际摘录',
              urls: ['https://example.com/' + (label === '甲' ? 'a' : 'b')],
            },
          ],
        },
      },
    ]
    const raw = events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join('')
    // 刻意分片事件和 UTF-8 字节，验证过滤器不会吞失 SDK 原生文本/工具帧。
    const bytes = Buffer.from(raw)
    for (let i = 0; i < bytes.length; i += 23) res.write(bytes.subarray(i, i + 23))
    res.end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw Error('fixture')
    const model = configuredModel({
      AI_MODEL: 'fixture-model',
      AI_BASE_URL: 'http://127.0.0.1:' + addr.port + '/v1',
      AI_API_KEY: 'fixture-key',
    })!
    const run = async (label: string) => {
      const scope = extractorScope(2)
      const value = await withExtractor(scope, async () => {
        const result = streamText({
          model,
          prompt: label,
          maxRetries: 0,
          tools: { web_search: openai.tools.webSearch({}) },
          ...reasoningOptions(),
        })
        await result.consumeStream()
        return { text: await result.text, sources: await result.sources }
      })
      return { scope, value }
    }
    const [a, b] = await Promise.all([run('甲'), run('乙')])
    expect(a.value.text).toBe('甲结果')
    expect(b.value.text).toBe('乙结果')
    expect(a.scope.usage).toEqual([{ search: 4, extractor: 3 }])
    expect(a.scope.items).toHaveLength(1)
    expect(b.scope.items).toHaveLength(1)
    expect(a.scope.items).toMatchObject([
      { status: 'succeeded', excerpt: '甲的实际摘录', urls: ['https://example.com/a'] },
    ])
    expect(b.scope.items).toMatchObject([
      { status: 'succeeded', excerpt: '乙的实际摘录', urls: ['https://example.com/b'] },
    ])
    expect(a.value.sources).toMatchObject([{ sourceType: 'url', url: 'https://example.com/a' }])
    expect(bodies.every((body) => body.enable_thinking === true)).toBe(true)
    expect(bodies[0]).toMatchObject({ tools: [{ type: 'web_search' }, { type: 'web_extractor' }] })
    expect(JSON.stringify(bodies)).not.toContain('"type":"function"')
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
