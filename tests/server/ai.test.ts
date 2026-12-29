import { describe, expect, it } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../../server/app.ts'
import { configuredModel, modelMaxOutputTokens } from '../../server/models.ts'
import { createRegistry } from '../../server/executors.ts'
import {
  buildGeneratedDocument,
  buildBuiltinDocument,
  extractJson,
  executeAgent,
  generateWorkflow,
} from '../../server/ai.ts'
import { readArticle, extractArticle, isPublicAddress, webpageUrl } from '../../server/webpage.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { StudioStore } from '../../server/storage.ts'
import { documentSchema, validateDocument } from '../../studio/document.ts'
import { ExecutorRegistry } from '../../src/executor.ts'
import type { WorkflowRun } from '../../src/types.ts'

const plan = {
  name: '文章总结',
  nodes: [
    { id: 'start', type: 'start', title: '开始', prompt: '' },
    { id: 'read', type: 'read-webpage', title: '阅读正文', prompt: '' },
    { id: 'summary', type: 'agent', title: '总结', prompt: '总结正文并给出来源' },
    { id: 'end', type: 'end', title: '结束', prompt: '' },
  ],
  edges: [
    { from: 'start', to: 'read' },
    { from: 'read', to: 'summary' },
    { from: 'summary', to: 'end' },
  ],
}
const refinement = {
  name: '文章总结',
  agents: [{ id: 'summary', title: '总结', prompt: '按来源总结正文' }],
}
const usage = {
  inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 3, text: 3, reasoning: undefined },
}
const answer = (text: string) => ({
  content: [{ type: 'text' as const, text }],
  finishReason: { unified: 'stop' as const, raw: 'stop' },
  usage,
  warnings: [],
})
const reader = async (url: string) => ({
  url,
  title: '示例文章',
  text: 'DAG 的依赖驱动调度',
  truncated: false,
})
async function waitFor(engine: WorkflowEngine, id: string): Promise<WorkflowRun> {
  for (let i = 0; i < 100; i++) {
    const run = engine.getRun(id)
    if (run.status !== 'running' && run.status !== 'pending') return run
    await delay(10)
  }
  throw Error('运行未完成')
}

describe('AI 生成与执行', () => {
  it('输出预算优先级：节点 > 模型 > 全局；null/auto 允许使用 Provider 默认', () => {
    const env = {
      AI_MAX_OUTPUT_TOKENS: '32768',
      AI_MODEL_OUTPUT_TOKENS: '{"deepseek":65536,"local":8192,"auto":null}',
    }
    expect(modelMaxOutputTokens('other', undefined, {})).toBe(32768)
    expect(modelMaxOutputTokens('deepseek', undefined, env)).toBe(65536)
    expect(modelMaxOutputTokens('local', 16384, env)).toBe(16384)
    expect(modelMaxOutputTokens('other', undefined, env)).toBe(32768)
    expect(modelMaxOutputTokens('auto', undefined, env)).toBeUndefined()
    expect(modelMaxOutputTokens('deepseek', null, env)).toBeUndefined()
    expect(
      modelMaxOutputTokens('other', undefined, { AI_MAX_OUTPUT_TOKENS: 'auto' }),
    ).toBeUndefined()
    expect(() => modelMaxOutputTokens('other', undefined, { AI_MAX_OUTPUT_TOKENS: '-1' })).toThrow()
    expect(() =>
      modelMaxOutputTokens('other', undefined, { AI_MODEL_OUTPUT_TOKENS: '{"other":"bad"}' }),
    ).toThrow()
  })
  it('工作流生成遇到 length 不接受完整或不完整 JSON', async () => {
    for (const text of [JSON.stringify(plan), '{"name":']) {
      const model = new MockLanguageModelV4({
        doGenerate: { ...answer(text), finishReason: { unified: 'length', raw: 'length' } },
      })
      await expect(
        generateWorkflow(model, '设计文章总结工作流', undefined, 'custom'),
      ).rejects.toThrow('长度限制')
    }
  })
  it('模板与自定义工作流生成统一使用模型输出预算', async () => {
    const template = new MockLanguageModelV4({ doGenerate: answer(JSON.stringify(refinement)) })
    const custom = new MockLanguageModelV4({ doGenerate: answer(JSON.stringify(plan)) })
    await generateWorkflow(template, '设计文章总结工作流', undefined, 'knowledge')
    await generateWorkflow(custom, '设计文章总结工作流', undefined, 'custom')
    expect(template.doGenerateCalls[0]?.maxOutputTokens).toBe(32768)
    expect(custom.doGenerateCalls[0]?.maxOutputTokens).toBe(32768)
  })
  it('通过真实 SDK 结构化输出生成 DAG，校验、保存、编辑、执行任务与结果持久化', async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [answer(JSON.stringify(refinement)), answer('文章总结：依赖满足后节点就绪。')],
    })
    const store = new StudioStore(':memory:')
    const engine = new WorkflowEngine(createRegistry(model, reader), { store })
    const app = createApp({ store, engine, model })
    const post = (path: string, body: unknown, method = 'POST') =>
      app.request('http://localhost' + path, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    try {
      const generated = await post('/api/workflows/generate', {
        prompt: '设计读取公开文章并总结的工作流',
      })
      expect(generated.status).toBe(200)
      const doc = documentSchema.parse(await generated.json())
      expect(doc.version).toBe(0)
      expect(store.listDocuments()).toHaveLength(0)
      const created = documentSchema.parse(await (await post('/api/workflows', doc)).json())
      created.name = '知识收集与总结'
      const updated = documentSchema.parse(
        await (await post('/api/workflows/' + created.definition.id, created, 'PUT')).json(),
      )
      expect(updated.version).toBe(2)
      const started = await post('/api/workflows/' + created.definition.id + '/runs', {
        version: 2,
        input: 'https://example.com/article',
      })
      expect(started.status).toBe(201)
      const run = await waitFor(engine, ((await started.json()) as WorkflowRun).id)
      expect(run.status).toBe('succeeded')
      expect(run.nodes.summary?.output).toMatchObject({
        text: '文章总结：依赖满足后节点就绪。',
        usage: { totalTokens: 8 },
      })
      expect(run.nodes.end?.output).toMatchObject({
        summary: { text: '文章总结：依赖满足后节点就绪。' },
      })
      expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toContain('DAG 的依赖驱动调度')
      expect(store.getDocument(doc.definition.id).name).toBe('知识收集与总结')
    } finally {
      store.close()
    }
  })
  it('拒绝无效 DAG、未连接节点、伪审批和 Agent 自动重试', () => {
    expect(() =>
      buildGeneratedDocument({ ...plan, edges: [...plan.edges, { from: 'end', to: 'start' }] }),
    ).toThrow()
    expect(() => buildGeneratedDocument({ ...plan, edges: plan.edges.slice(1) })).toThrow()
    const doc = buildGeneratedDocument(plan)
    doc.definition.nodes.find((n) => n.id === 'summary')!.idempotent = true
    expect(() => validateDocument(doc)).toThrow(/自动重试/)
    const bad = buildGeneratedDocument(plan)
    const node = bad.definition.nodes.find((n) => n.id === 'summary')!
    node.executor = 'approval'
    bad.meta.summary!.type = 'approval'
    expect(() => validateDocument(bad)).toThrow(/未注册/)
  })
  it('忽略结构化输出的模型从 Markdown 正文提取 JSON，仍经 Zod 与 DAG 校验', async () => {
    const nodes = plan.nodes.map(({ title, ...node }) => ({
      ...node,
      ...(node.id === 'summary'
        ? { label: '兼容标签' }
        : node.id === 'read'
          ? { name: '兼容名称' }
          : node.id === 'end'
            ? {}
            : { title }),
    }))
    const text =
      '## 工作流结构\n\n```json\n' +
      JSON.stringify({ workflow: { ...plan, nodes } }) +
      '\n```\n\n## 说明\n这是严格 DAG。'
    expect(() => extractJson('没有 JSON')).toThrow()
    expect(() => extractJson('{"name":"a"')).toThrow(/不完整/)
    const model = new MockLanguageModelV4({ doGenerate: [answer(text)] })
    const doc = await generateWorkflow(model, '生成一篇文章总结的工作流', undefined, 'custom')
    expect(doc.name).toBe('文章总结')
    expect(doc.meta.summary?.title).toBe('兼容标签')
    expect(doc.meta.read?.title).toBe('兼容名称')
    expect(doc.meta.end?.title).toBe('结束')
    const invalid = new MockLanguageModelV4({
      doGenerate: [
        answer(
          '说明文字\n```json\n' +
            JSON.stringify({
              ...plan,
              nodes,
              edges: [...plan.edges, { from: 'end', to: 'start' }],
            }) +
            '\n```',
        ),
      ],
    })
    await expect(
      generateWorkflow(invalid, '生成一篇文章总结的工作流', undefined, 'custom'),
    ).rejects.toThrow()
    const templateModel = new MockLanguageModelV4({
      doGenerate: [answer('说明文字\n```json\n' + JSON.stringify(refinement) + '\n```')],
    })
    const templated = await generateWorkflow(templateModel, '设计读取公开文章并总结的工作流')
    expect(templated.name).toBe('文章总结')
  })
  it('真实 ToolLoopAgent 工具循环仅允许读取用户指定 URL', async () => {
    let urlRead = ''
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [
            { type: 'tool-call', toolCallId: 'read', toolName: 'read_webpage', input: '{}' },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage,
          warnings: [],
        },
        answer('总结完成'),
      ],
    })
    const result = await executeAgent(
      model,
      {
        runId: 'run',
        nodeId: 'agent',
        attempt: 1,
        idempotencyKey: 'run:agent',
        input: 'https://example.com/article',
        upstream: {},
        config: { prompt: '总结内容', allowReadWebpage: true },
        signal: new AbortController().signal,
      },
      async (url) => {
        urlRead = url
        return reader(url)
      },
    )
    expect(urlRead).toBe('https://example.com/article')
    expect(result.tools).toEqual([{ name: 'read_webpage', id: 'read' }])
    expect(result.toolResults).toMatchObject([
      { name: 'read_webpage', id: 'read', status: 'succeeded' },
    ])
    expect(result.text).toBe('总结完成')
    expect(model.doGenerateCalls).toHaveLength(2)
    expect(model.doGenerateCalls.map((call) => call.maxOutputTokens)).toEqual([32768, 32768])
  })
  it('Agent 节点显式设置预算及 auto 时，实际调用按节点设置传递', async () => {
    for (const [limit, expected] of [
      [65536, 65536],
      [null, undefined],
    ] as const) {
      const model = new MockLanguageModelV4({ doGenerate: answer('完成') })
      await executeAgent(model, {
        runId: 'run',
        nodeId: 'agent',
        attempt: 1,
        idempotencyKey: 'run:agent',
        input: '任务',
        upstream: {},
        config: { prompt: '总结内容', maxOutputTokens: limit },
        signal: new AbortController().signal,
      })
      expect(model.doGenerateCalls[0]?.maxOutputTokens).toBe(expected)
    }
  })
  it('Agent 按环境变量传递推理强度与输出预算', async () => {
    const previousEffort = process.env.AI_REASONING_EFFORT
    const previousTokens = process.env.AI_MAX_OUTPUT_TOKENS
    process.env.AI_REASONING_EFFORT = 'low'
    process.env.AI_MAX_OUTPUT_TOKENS = '9000'
    try {
      const model = new MockLanguageModelV4({ doGenerate: [answer('完成')] })
      await executeAgent(model, {
        runId: 'run',
        nodeId: 'agent',
        attempt: 1,
        idempotencyKey: 'run:agent',
        input: '任务',
        upstream: {},
        config: { prompt: '总结内容' },
        signal: new AbortController().signal,
      })
      expect(model.doGenerateCalls[0]?.maxOutputTokens).toBe(9000)
      expect(model.doGenerateCalls[0]?.providerOptions).toMatchObject({
        openai: { reasoningEffort: 'low', store: false, forceReasoning: true },
      })
    } finally {
      if (previousEffort === undefined) delete process.env.AI_REASONING_EFFORT
      else process.env.AI_REASONING_EFFORT = previousEffort
      if (previousTokens === undefined) delete process.env.AI_MAX_OUTPUT_TOKENS
      else process.env.AI_MAX_OUTPUT_TOKENS = previousTokens
    }
  })
  it('未配置模型时拒绝生成与运行真实 Agent，普通 DAG 无需密钥', async () => {
    const store = new StudioStore(':memory:')
    const engine = new WorkflowEngine(createRegistry(null), { store })
    const app = createApp({ store, engine, model: null })
    try {
      const doc = store.createDocument(buildGeneratedDocument(plan))
      for (const [path, body] of [
        ['/api/workflows/generate', { prompt: '生成知识收集' }],
        [
          '/api/workflows/' + doc.definition.id + '/runs',
          { version: doc.version, input: 'https://example.com' },
        ],
      ] as const) {
        const res = await app.request('http://localhost' + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        expect(res.status).toBe(400)
      }
      expect(store.list()).toHaveLength(0)
    } finally {
      store.close()
    }
  })
  it('网页读取拒绝本地、保留地址、凭据和非标准端口；正文不执行脚本', async () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.1',
      '169.254.169.254',
      '::1',
      '::ffff:10.0.0.1',
      '192.168.0.1',
      '100.64.0.1',
    ])
      expect(isPublicAddress(ip)).toBe(false)
    expect(isPublicAddress('1.1.1.1')).toBe(true)
    expect(() => webpageUrl('http://a:b@example.com')).toThrow()
    expect(() => webpageUrl('http://example.com:8080')).toThrow()
    await expect(readArticle('http://127.0.0.1', new AbortController().signal)).rejects.toThrow(
      /不允许/,
    )
    const result = extractArticle(
      '<html><title>测试</title><body><nav>导航</nav><article><p>正文</p><script>危险代码</script><p>第二段</p></article></body></html>',
      'https://example.com',
    )
    expect(result.text).toBe('正文\n第二段')
    expect(result.title).toBe('测试')
  })
  it('忽略 AbortSignal 的迟到输出不会成功并激活下游', async () => {
    const registry = new ExecutorRegistry().register('late', async () => {
      await delay(30)
      return 'late'
    })
    const engine = new WorkflowEngine(registry)
    const id = engine.createRun({
      id: 'late',
      nodes: [
        { id: 'a', executor: 'late', timeoutMs: 5 },
        { id: 'b', executor: 'late' },
      ],
      edges: [{ from: 'a', to: 'b' }],
    })
    const result = await engine.execute(id)
    expect(result.status).toBe('uncertain')
    expect(result.nodes.a?.output).toBeUndefined()
    expect(result.nodes.b?.attempts).toBe(0)
  })
})

type StrictSchema = {
  properties?: Record<string, StrictSchema>
  required?: string[]
  items?: StrictSchema
}
function allPropertiesRequired(schema: StrictSchema): boolean {
  const props = schema.properties ?? {}
  const names = Object.keys(props)
  const required = new Set(schema.required ?? [])
  return (
    names.every((name) => required.has(name)) &&
    names.length === required.size &&
    Object.values(props).every(allPropertiesRequired) &&
    (!schema.items || allPropertiesRequired(schema.items))
  )
}

it('真实 Responses SDK transport: 结构化、普通 Agent、远程搜索与函数循环', async () => {
  const bodies: Record<string, unknown>[] = []
  const paths: string[] = []
  const fixture = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
    bodies.push(body)
    paths.push(req.url ?? '')
    const format = (
      body.text as
        | { format?: { type: string; strict?: boolean; schema?: StrictSchema } }
        | undefined
    )?.format
    const schema = format?.schema
    if (
      format?.type === 'json_schema' &&
      (!format.strict || !schema || !allPropertiesRequired(schema))
    ) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message: 'invalid schema',
            type: 'invalid_request_error',
            code: 'invalid_json_schema',
          },
        }),
      )
      return
    }
    const tools = body.tools as { type: string; name?: string }[] | undefined
    const output: unknown[] = []
    const inputText = JSON.stringify(body.input)
    const xiaomi = inputText.includes('小米汽车')
    const search = tools?.some((t) => t.type === 'web_search')
    if (search)
      output.push({
        type: 'web_search_call',
        id: 'ws_1',
        status: 'completed',
        action: {
          type: 'search',
          query: '公开主题',
          sources: [{ type: 'url', url: 'https://example.com/source' }],
        },
      })
    const extractor = tools?.some((t) => t.type === 'web_extractor')
    if (extractor && inputText.includes('协议不支持')) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            type: 'invalid_request_error',
            code: 'unsupported_tool',
            message: 'fixture-only',
          },
        }),
      )
      return
    }
    if (extractor)
      output.push({
        type: 'web_extractor_call',
        goal: 'https://example.com/source',
        output: inputText.includes('空摘录') ? '' : '实际远程协议测试摘录',
        ...(inputText.includes('混合来源')
          ? { urls: ['https://example.com/source', 'https://example.com/other'] }
          : {}),
      })
    const code = tools?.some((t) => t.type === 'code_interpreter')
    if (code)
      output.push({
        type: 'code_interpreter_call',
        id: 'ci_1',
        status: 'completed',
        container_id: 'test-container',
        code: 'print(2+3)',
        outputs: [{ type: 'logs', logs: '5' }],
      })
    const local = tools?.some((t) => t.type === 'function' && t.name === 'calculator')
    const hasFunctionOutput = JSON.stringify(body.input).includes('function_call_output')
    if (local && !hasFunctionOutput)
      output.push({
        type: 'function_call',
        id: 'fc_1',
        call_id: 'call_1',
        name: 'calculator',
        arguments: '{"operation":"sum","values":[2,3]}',
      })
    else
      output.push({
        type: 'message',
        role: 'assistant',
        id: 'msg_1',
        content: [
          {
            type: 'output_text',
            text: schema
              ? JSON.stringify(
                  schema.properties?.checks
                    ? {
                        checks: Array.from({ length: xiaomi ? 3 : 1 }, (_, criterionId) => ({
                          criterionId,
                          passed: true,
                          reason: 'fixture 协议验证，不代表实际事实',
                          evidence: '实际远程协议测试摘录',
                        })),
                      }
                    : schema.properties?.nodes
                      ? { ...plan, nodes: plan.nodes.map((n) => ({ ...n, tools: [] })) }
                      : xiaomi
                        ? {
                            name: '小米汽车公众号（协议测试）',
                            agents: ['facts', 'outline', 'draft', 'reviewer', 'revision'].map(
                              (id) => ({
                                id,
                                title: id,
                                prompt: 'fixture 仅验证编排协议，不代表实际小米事实',
                              }),
                            ),
                          }
                        : refinement,
                )
              : local
                ? '计算结果5'
                : xiaomi ||
                    JSON.stringify(body.input).includes('知识总结') ||
                    JSON.stringify(body.input).includes('根据实际远程摘录总结')
                  ? '实际远程协议测试摘录 https://example.com/source（非全文）'
                  : '本地协议测试结果',
            annotations: [],
          },
        ],
      })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        id: 'resp_test',
        object: 'response',
        status: 'completed',
        created_at: 1,
        model: 'fixture-model',
        output,
        usage: {
          input_tokens: 10,
          output_tokens: 4,
          total_tokens: 14,
          ...(search
            ? {
                x_tools: {
                  web_search: { count: 3 },
                  ...(extractor ? { web_extractor: { count: 2 } } : {}),
                },
              }
            : {}),
        },
      }),
    )
  })
  await new Promise<void>((resolve) => fixture.listen(0, '127.0.0.1', resolve))
  const old = process.env.AI_REASONING_EFFORT,
    oldTokens = process.env.AI_MAX_OUTPUT_TOKENS
  try {
    const address = fixture.address()
    if (!address || typeof address === 'string') throw Error('fixture unavailable')
    const model = configuredModel({
      AI_MODEL: 'fixture-model',
      AI_BASE_URL: 'http://127.0.0.1:' + address.port + '/v1',
      AI_API_KEY: 'test-only',
    })!
    const custom = await generateWorkflow(model, '生成一篇文章总结的工作流', undefined, 'custom')
    expect(custom.definition.nodes).toHaveLength(4)
    expect(
      (await generateWorkflow(model, '生成一篇文章总结的工作流')).definition.nodes,
    ).toHaveLength(5)
    process.env.AI_REASONING_EFFORT = 'low'
    process.env.AI_MAX_OUTPUT_TOKENS = '9000'
    const ctx = {
      runId: 'run',
      nodeId: 'a',
      attempt: 1,
      idempotencyKey: 'run:a',
      input: '公开题目',
      upstream: {},
      signal: new AbortController().signal,
    }
    const result = await executeAgent(model, { ...ctx, config: { prompt: '生成文本' } })
    expect(result.text).toBe('本地协议测试结果')
    expect(result.usage).toMatchObject({ inputTokens: 10, outputTokens: 4, totalTokens: 14 })
    const searched = await executeAgent(model, { ...ctx, config: { tools: ['webSearch'] } })
    expect(searched.nativeSearch).toMatchObject({
      requested: true,
      count: 3,
      observedCalls: 1,
      status: 'sources',
    })
    expect(searched.evidence).toMatchObject([
      { url: 'https://example.com/source', status: 'unverified' },
    ])
    const calculated = await executeAgent(model, { ...ctx, config: { tools: ['calculator'] } })
    expect(calculated.toolResults).toMatchObject([
      { name: 'calculator', status: 'succeeded', output: { result: 5 } },
    ])
    expect(calculated.text).toBe('计算结果5')
    const interpreted = await executeAgent(model, {
      ...ctx,
      config: { tools: ['codeInterpreter'] },
    })
    expect(interpreted.toolResults).toMatchObject([
      {
        name: 'code_interpreter',
        status: 'succeeded',
        output: { outputs: [{ type: 'logs', logs: '5' }] },
      },
    ])
    expect(bodies.at(-1)).toMatchObject({
      tools: [
        {
          type: 'code_interpreter',
          container: { type: 'auto', network_policy: { type: 'disabled' } },
        },
      ],
    })
    expect(JSON.stringify(bodies.at(-1))).not.toContain('file_ids')
    const extracted = await executeAgent(
      model,
      { ...ctx, config: { tools: ['webSearch', 'webExtractor'] } },
      async () => {
        throw Error('不允许隐式本地读取')
      },
    )
    expect(extracted.evidence).toMatchObject([
      { url: 'https://example.com/source', status: 'extracted', summary: '实际远程协议测试摘录' },
    ])
    expect(extracted.nativeExtraction).toMatchObject({ count: 2, observedItems: 1 })
    expect(extracted.toolResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'web_extractor', status: 'returned' }),
      ]),
    )
    expect(bodies.at(-1)).toMatchObject({
      enable_thinking: true,
      tools: [{ type: 'web_search' }, { type: 'web_extractor' }],
    })
    expect(paths.every((p) => p === '/v1/responses')).toBe(true)
    expect(
      bodies.every((b) => !('messages' in b) && !('enable_search' in b) && b.store === false),
    ).toBe(true)
    expect(bodies[0]).toMatchObject({
      text: {
        format: {
          type: 'json_schema',
          strict: true,
          schema: {
            properties: {
              nodes: { items: { required: ['id', 'type', 'title', 'prompt', 'tools'] } },
            },
          },
        },
      },
    })
    expect(bodies[2]).toMatchObject({
      model: 'fixture-model',
      reasoning: { effort: 'low' },
      max_output_tokens: 9000,
    })
    expect(bodies[3]).toMatchObject({ tools: [{ type: 'web_search' }] })
    const doc = buildBuiltinDocument(
      'knowledge',
      false,
      '请分析 https://example.com/source 网页正文',
      true,
    )
    const engine = new WorkflowEngine(
      createRegistry(model, async () => {
        throw Error('remote route must not use local reader')
      }),
    )
    const run = await engine.execute(
      engine.createRun(doc.definition, '请分析 https://example.com/source 网页正文'),
    )
    expect(run.status, run.nodes.verify?.error).toBe('succeeded')
    expect(run.nodes.read?.output).toMatchObject({
      evidence: [{ status: 'extracted', url: 'https://example.com/source' }],
    })
    expect(run.nodes.verify?.output).toMatchObject({ passed: true })

    // 通过真实官方 SDK HTTP + WorkflowEngine 验证完整事实编排，网页与文稿仅是本地 fixture。
    const task = '生成一篇关于小米汽车的微信公众号文章'
    const generated = await generateWorkflow(model, task)
    const before = bodies.length
    const contentRun = await engine.execute(engine.createRun(generated.definition, task))
    expect(contentRun.status, contentRun.nodes.verify?.error).toBe('succeeded')
    expect(contentRun.nodes.facts?.output).toMatchObject({
      nativeSearch: { count: 3 },
      nativeExtraction: { count: 2 },
      evidence: [{ status: 'extracted' }],
    })
    expect(contentRun.nodes.verify?.output).toMatchObject({ passed: true })
    expect(
      bodies.slice(before).filter((b) => Array.isArray(b.tools) && b.tools.length),
    ).toHaveLength(1)
    const multi = await executeAgent(model, {
      ...ctx,
      input: '混合来源公开资料',
      config: { tools: ['webSearch', 'webExtractor'] },
    })
    expect(multi.evidence.every((e) => e.status === 'unverified')).toBe(true)
    await expect(
      executeAgent(model, {
        ...ctx,
        input: '空摘录公开资料',
        config: { tools: ['webSearch', 'webExtractor'] },
      }),
    ).rejects.toMatchObject({ failure: { code: 'tool_error' } })
    await expect(
      executeAgent(model, {
        ...ctx,
        input: '协议不支持',
        config: { tools: ['webSearch', 'webExtractor'] },
      }),
    ).rejects.toMatchObject({ failure: { code: 'tool_configuration' } })
    await expect(
      executeAgent(model, {
        ...ctx,
        input: 'http://198.18.1.83',
        config: { tools: ['webSearch', 'webExtractor'] },
      }),
    ).rejects.toMatchObject({ failure: { code: 'input_error' } })

    expect(bodies[0]?.max_output_tokens).toBe(32768)
    await executeAgent(model, { ...ctx, config: { maxOutputTokens: 65536 } })
    await executeAgent(model, { ...ctx, config: { maxOutputTokens: null } })
    expect(bodies.at(-2)?.max_output_tokens).toBe(65536)
    expect(bodies.at(-1)).not.toHaveProperty('max_output_tokens')
  } finally {
    if (old === undefined) delete process.env.AI_REASONING_EFFORT
    else process.env.AI_REASONING_EFFORT = old
    if (oldTokens === undefined) delete process.env.AI_MAX_OUTPUT_TOKENS
    else process.env.AI_MAX_OUTPUT_TOKENS = oldTokens
    await new Promise<void>((resolve, reject) => fixture.close((e) => (e ? reject(e) : resolve())))
  }
})
