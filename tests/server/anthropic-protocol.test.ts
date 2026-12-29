import { createServer } from 'node:http'
import { anthropic } from '@ai-sdk/anthropic'
import { generateText, Output, streamText } from 'ai'
import { z } from 'zod'
import { it, expect } from 'vitest'
import { configuredModel } from '../../server/models.ts'
import { executeAgent, buildBuiltinDocument } from '../../server/ai.ts'
import { createRegistry } from '../../server/executors.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { agentConfigSchema } from '../../studio/document.ts'

const url = 'https://example.com/article'
const excerpt = '测试专用真实协议回执，不代表实际网页。'
const usage = {
  input_tokens: 10,
  output_tokens: 5,
  server_tool_use: { web_search_requests: 1, web_fetch_requests: 1 },
}
const remote = [
  {
    type: 'server_tool_use',
    id: 'srvtoolu_search',
    name: 'web_search',
    input: { query: '公开主题' },
  },
  {
    type: 'web_search_tool_result',
    tool_use_id: 'srvtoolu_search',
    content: [
      {
        type: 'web_search_result',
        url,
        title: '测试资料',
        encrypted_content: 'test',
        page_age: null,
      },
    ],
  },
  { type: 'server_tool_use', id: 'srvtoolu_fetch', name: 'web_fetch', input: { url } },
  {
    type: 'web_fetch_tool_result',
    tool_use_id: 'srvtoolu_fetch',
    content: {
      type: 'web_fetch_result',
      url,
      retrieved_at: null,
      content: {
        type: 'document',
        title: '测试资料',
        source: { type: 'text', media_type: 'text/plain', data: excerpt },
      },
    },
  },
]
const text = { type: 'text', text: excerpt + ' ' + url, citations: [] }
const message = (content: unknown[], stop_reason = 'end_turn') => ({
  id: 'msg_fixture',
  type: 'message',
  role: 'assistant',
  model: 'deepseek-v4.1-flash-1214',
  content,
  stop_reason,
  stop_sequence: null,
  usage,
})

it('真实 Anthropic SDK HTTP/SSE：原生搜索抓取、用量、失败、实际 DAG 与不扩大旧权限', async () => {
  const calls: { path: string; headers: Record<string, unknown>; body: Record<string, unknown> }[] =
    []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.from(c))
    const body = JSON.parse(Buffer.concat(chunks).toString())
    calls.push({ path: req.url ?? '', headers: req.headers, body })
    const prompt = JSON.stringify(body.messages)
    const tools = body.tools ?? []
    const fetchEnabled = tools.some((t: { name: string }) => t.name === 'web_fetch')
    const searchEnabled = tools.some((t: { name: string }) => t.name === 'web_search')
    const jsonTool = tools.find((t: { name: string }) => t.name === 'json')
    let content: unknown[] = [text]
    let stop = 'end_turn'
    if (searchEnabled && !prompt.includes('无实际工具')) {
      content = [...remote.slice(0, 2), ...(fetchEnabled ? remote.slice(2) : []), text]
      if (prompt.includes('抓取失败'))
        content = [
          ...remote.slice(0, 3),
          {
            type: 'web_fetch_tool_result',
            tool_use_id: 'srvtoolu_fetch',
            content: { type: 'web_fetch_tool_result_error', error_code: 'url_not_accessible' },
          },
          text,
        ]
    }
    if (
      tools.some((t: { name: string }) => t.name === 'calculator') &&
      !prompt.includes('tool_result')
    ) {
      content = [
        {
          type: 'tool_use',
          id: 'toolu_calc',
          name: 'calculator',
          input: { operation: 'sum', values: [2, 3] },
        },
      ]
      stop = 'tool_use'
    }
    if (jsonTool) {
      const props = jsonTool.input_schema?.properties ?? {}
      const result = props.checks
        ? { checks: [{ criterionId: 0, passed: true, reason: '测试依据', evidence: excerpt }] }
        : { answer: '测试结构化输出' }
      content = [{ type: 'tool_use', id: 'toolu_json', name: 'json', input: result }]
      stop = 'tool_use'
    }
    if (body.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const send = (event: unknown) => res.write('data: ' + JSON.stringify(event) + '\n\n')
      send({
        type: 'message_start',
        message: {
          ...message([]),
          stop_reason: null,
          usage: { input_tokens: 10, output_tokens: 0 },
        },
      })
      for (let index = 0; index < content.length; index++) {
        const part = content[index] as Record<string, unknown>
        if (part.type === 'text') {
          send({
            type: 'content_block_start',
            index,
            content_block: { type: 'text', text: '', citations: [] },
          })
          send({
            type: 'content_block_delta',
            index,
            delta: { type: 'text_delta', text: part.text },
          })
        } else if (part.type === 'server_tool_use') {
          send({ type: 'content_block_start', index, content_block: { ...part, input: {} } })
          send({
            type: 'content_block_delta',
            index,
            delta: { type: 'input_json_delta', partial_json: JSON.stringify(part.input) },
          })
        } else send({ type: 'content_block_start', index, content_block: part })
        send({ type: 'content_block_stop', index })
      }
      send({
        type: 'message_delta',
        delta: { stop_reason: stop, stop_sequence: null },
        usage: { output_tokens: 5, server_tool_use: usage.server_tool_use },
      })
      send({ type: 'message_stop' })
      res.end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(message(content, stop)))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw Error('local fixture')
    const model = configuredModel({
      AI_MODEL: 'deepseek-v4.1-flash-1214',
      AI_BASE_URL: 'http://127.0.0.1:' + addr.port + '/v1',
      AI_API_KEY: 'fixture-key',
    })!
    expect(typeof model === 'string' ? '' : model.provider).toBe('anthropic.messages')
    expect((await generateText({ model, prompt: '普通问答' })).text).toContain(excerpt)
    const structured = await generateText({
      model,
      prompt: '结构化',
      output: Output.object({ schema: z.object({ answer: z.string() }) }),
    })
    expect(structured.output.answer).toBe('测试结构化输出')
    const base = {
      runId: 'r',
      nodeId: 'n',
      attempt: 1,
      idempotencyKey: 'r:n',
      input: '总结 ' + url,
      upstream: {},
      signal: new AbortController().signal,
    }
    const calculated = await executeAgent(model, {
      ...base,
      input: '计算',
      config: { tools: ['calculator'] },
    })
    expect(calculated.toolResults).toMatchObject([
      { name: 'calculator', status: 'succeeded', output: { result: 5 } },
    ])
    const result = await executeAgent(model, {
      ...base,
      config: { tools: ['webSearch', 'webFetch'] },
    })
    expect(result.evidence).toMatchObject([{ url, status: 'extracted', summary: excerpt }])
    expect(result.nativeSearch).toMatchObject({ count: 1, observedCalls: 1 })
    expect(result.nativeExtraction).toMatchObject({ count: 1, observedItems: 1 })
    expect(result.toolResults).toMatchObject([
      { name: 'web_search', status: 'succeeded' },
      {
        name: 'web_fetch',
        status: 'succeeded',
        output: { urls: [url], excerpt, truncated: false },
      },
    ])
    const native = calls.at(-1)!
    expect(native.path).toBe('/v1/messages')
    expect(native.headers['x-api-key']).toBe('fixture-key')
    expect(native.headers['anthropic-version']).toBeDefined()
    expect(native.body.system).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'text',
          text: 'x-anthropic-billing-header: cc_entrypoint=cli;',
        }),
      ]),
    )
    expect(native.body.tools).toMatchObject([
      { type: 'web_search_20250305', name: 'web_search', max_uses: 8 },
      { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: 2 },
    ])
    expect(JSON.stringify(native.body)).not.toContain('web_extractor')
    expect(agentConfigSchema.parse({ tools: ['webSearch', 'webExtractor'] }).tools).toEqual([
      'webSearch',
      'webFetch',
    ])
    const previous = calls.length
    await expect(
      executeAgent(model, { ...base, config: { tools: ['codeInterpreter'] } }),
    ).rejects.toMatchObject({ failure: { code: 'tool_configuration' } })
    expect(calls).toHaveLength(previous)
    await expect(
      executeAgent(model, {
        ...base,
        input: '无实际工具',
        config: { tools: ['webSearch', 'webFetch'] },
      }),
    ).rejects.toMatchObject({ failure: { code: 'tool_error' } })
    await expect(
      executeAgent(model, {
        ...base,
        input: '抓取失败',
        config: { tools: ['webSearch', 'webFetch'] },
      }),
    ).rejects.toMatchObject({ failure: { code: 'tool_error' } })
    const stream = streamText({
      model,
      prompt: '流式抓取',
      tools: {
        web_search: anthropic.tools.webSearch_20250305({}),
        web_fetch: anthropic.tools.webFetch_20250910({}),
      },
    })
    await stream.consumeStream()
    expect(await stream.text).toContain(excerpt)
    expect(await stream.toolResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          toolName: 'web_fetch',
          output: expect.objectContaining({ url }),
        }),
      ]),
    )
    const doc = buildBuiltinDocument('knowledge', false, '总结 ' + url, true)
    const engine = new WorkflowEngine(
      createRegistry(model, async () => {
        throw Error('禁止隐式本地读取')
      }),
    )
    const run = await engine.execute(engine.createRun(doc.definition, '总结 ' + url))
    expect(run.status, run.nodes.verify?.error).toBe('succeeded')
    expect(run.nodes.read?.output).toMatchObject({ evidence: [{ url, status: 'extracted' }] })
  } finally {
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
  }
})
