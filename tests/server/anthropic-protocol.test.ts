import { createServer } from 'node:http'
import { generateText, Output, streamText } from 'ai'
import { z } from 'zod'
import { it, expect, vi } from 'vitest'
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
}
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

it('真实 Anthropic SDK HTTP/SSE + Tavily 独立 HTTP 合约：工具、用量、失败、DAG 与旧权限', async () => {
  const calls: { path: string; headers: Record<string, unknown>; body: Record<string, unknown> }[] =
    []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.from(c))
    const body = JSON.parse(Buffer.concat(chunks).toString())
    calls.push({ path: req.url ?? '', headers: req.headers, body })
    const prompt = JSON.stringify(body.messages)
    const tools = body.tools ?? []
    const jsonTool = tools.find((t: { name: string }) => t.name === 'json')
    if (req.url === '/search' || req.url === '/extract') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify(
          req.url === '/search'
            ? {
                results: String(body.query).includes('无实际工具')
                  ? []
                  : [{ url, title: '测试资料', content: '线索' }],
              }
            : { results: [{ url, raw_content: excerpt }], failed_results: [] },
        ),
      )
      return
    }
    let content: unknown[] = [text]
    let stop = 'end_turn'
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
        usage: { output_tokens: 5 },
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
    const actualFetch = globalThis.fetch
    vi.stubGlobal('fetch', (target: string | URL | Request, init?: RequestInit) => {
      const targetUrl = String(target)
      return actualFetch(
        targetUrl.startsWith('https://api.tavily.com/')
          ? 'http://127.0.0.1:' + addr.port + new URL(targetUrl).pathname
          : target,
        init,
      )
    })
    vi.stubEnv('TAVILY_API_KEY', '')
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
      config: { tools: ['webSearch', 'webFetch'], webProvider: 'tavily' },
    })
    expect(result.evidence).toMatchObject([{ url, status: 'extracted', summary: excerpt }])
    expect(result).toMatchObject({ network: { searchRequests: 0, extractRequests: 1 } })
    expect(result.toolResults).toMatchObject([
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
    expect(JSON.stringify(native.body.system)).not.toContain('x-anthropic-billing-header')
    expect(JSON.stringify(native.body.tools ?? [])).not.toMatch(/web_search|web_fetch/)
    expect(JSON.stringify(native.body.messages)).toContain(excerpt)
    const extract = calls.find((c) => c.path === '/extract')!
    expect(extract.headers['x-tavily-access-mode']).toBe('keyless')
    expect(extract.body.urls).toEqual([url])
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
        config: { tools: ['webSearch', 'webFetch'], webProvider: 'tavily' },
      }),
    ).rejects.toMatchObject({ failure: { code: 'tool_error' } })
    const stream = streamText({ model, prompt: '流式响应' })
    await stream.consumeStream()
    expect(await stream.text).toContain(excerpt)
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
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
  }
})
