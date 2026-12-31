import { it, expect, vi, afterEach } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import {
  buildBuiltinDocument,
  buildGeneratedDocument,
  generateWorkflow,
  executeAgent,
} from '../../server/ai.ts'
import { agentConfigSchema } from '../../studio/agent.ts'
import { taskTools } from '../../studio/templates.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { createRegistry } from '../../server/executors.ts'
import { StudioStore } from '../../server/storage.ts'
import { StudioService } from '../../server/service.ts'
import { createApp } from '../../server/app.ts'
import { defaultNode, emptyDocument } from '../../studio/document.ts'
import { executeVerify } from '../../server/verify.ts'
import { runUsage } from '../../studio/run-usage.ts'
import { setTimeout as delay } from 'node:timers/promises'
import type { ExecutorContext, WorkflowRun } from '../../src/types.ts'
const usage = {
  inputTokens: { total: 2, noCache: 2, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
}
const answer = (text: string) => ({
  content: [{ type: 'text' as const, text }],
  finishReason: { unified: 'stop' as const, raw: 'stop' },
  usage,
  warnings: [],
})
const url = 'https://example.com/news'
const issue = '请生成一篇有关小米汽车近期公开事实的公众号文章'
afterEach(() => vi.unstubAllGlobals())
function networkFixture(withSource = true) {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (target: string, init: RequestInit) => {
    calls.push(target)
    if (target === 'https://api.tavily.com/search')
      return Response.json({
        results: withSource ? [{ url, title: '测试材料', content: '搜索线索' }] : [],
      })
    if (target === 'https://api.tavily.com/extract') {
      expect(JSON.parse(String(init.body)).urls).toEqual([url])
      return Response.json({ results: [{ url, raw_content: '测试材料' }], failed_results: [] })
    }
    throw Error('未授权外部请求')
  })
  return calls
}
const fixture = (_withSource: boolean, articleUrl = url, revise = false) =>
  new MockLanguageModelV4({
    provider: 'anthropic.messages',
    doGenerate: async (options) => {
      const last = options.prompt.at(-1)
      const part = last?.role === 'user' && last.content.find((p) => p.type === 'text')
      const payload = part && part.type === 'text' ? JSON.parse(part.text) : {}
      const schema =
        options.responseFormat?.type === 'json'
          ? (options.responseFormat.schema as { properties?: Record<string, unknown> })
          : undefined
      if (schema?.properties?.agents)
        return answer(
          JSON.stringify({
            name: '小米文章流程',
            agents: payload.agents.map((n: { id: string; title: string }) => ({
              id: n.id,
              title: n.title,
              prompt: '使用真实材料，不生成未经证实的断言',
            })),
          }),
        )
      if (schema?.properties?.checks)
        return answer(
          JSON.stringify({
            checks: payload.criteria.map((_: unknown, criterionId: number) => ({
              criterionId,
              passed: true,
              reason: '检查完成',
              evidence: '测试材料',
            })),
          }),
        )
      return answer(
        '测试材料：根据已提供资料分析，出处 ' + (revise && payload.revision ? url : articleUrl),
      )
    },
  })
it('公众号事实工作流真实生成、仅研究节点授权并传递冻结来源；纯润色无网络', async () => {
  const calls = networkFixture()
  const model = fixture(true)
  const { document: doc } = await generateWorkflow(model, issue)
  const agents = doc.definition.nodes
    .filter((n) => n.executor === 'agent')
    .map((n) => ({ id: n.id, config: agentConfigSchema.parse(n.config) }))
  expect(agents.find((a) => a.id === 'facts')?.config.tools).toEqual(['webSearch', 'webFetch'])
  expect(agents.filter((a) => a.id !== 'facts').every((a) => a.config.tools.length === 0)).toBe(
    true,
  )
  expect(agents.find((a) => a.id === 'revision')?.config.bindings).toContainEqual({
    name: 'evidence',
    source: 'upstream',
    nodeId: 'facts',
    path: ['evidence'],
  })
  expect(doc.definition.nodes.find((n) => n.id === 'verify')?.config).toMatchObject({
    source: 'revision',
    evidenceSource: 'facts',
    rework: { target: 'revision', maxRounds: 2 },
  })
  expect(taskTools('仅润色小米汽车公众号文稿，不联网')).toEqual([])
  const pure = buildBuiltinDocument('content', true, '仅润色现有小米汽车文章')
  expect(pure.definition.nodes.some((n) => n.id === 'facts')).toBe(false)
  const reads: string[] = []
  const engine = new WorkflowEngine(
    createRegistry(model, async (u) => {
      reads.push(u)
      return {
        url: u,
        title: '测试材料',
        text: '测试材料为非真实模型测试，具体事实未知',
        truncated: false,
      }
    }),
  )
  const run = await engine.execute(engine.createRun(doc.definition, issue))
  expect(run.status).toBe('succeeded')
  expect(reads).toEqual([])
  expect(calls).toEqual(['https://api.tavily.com/search', 'https://api.tavily.com/extract'])
  expect(run.nodes.facts?.output).toMatchObject({
    evidence: [{ url, status: 'extracted', publishedAt: null }],
    network: { searchRequests: 1, extractRequests: 1 },
  })
  expect(run.nodes.verify?.output).toMatchObject({ passed: true })
})
it('原生工具仅给线索、或文章杜撰来源，均不能通过事实验收；未支持的模型真实拒绝', async () => {
  for (const [model, kind] of [
    [fixture(false), 'missing_evidence'],
    [fixture(true, 'https://fake.example/a'), 'format_error'],
  ] as const) {
    networkFixture(kind !== 'missing_evidence')
    const engine = new WorkflowEngine(
      createRegistry(model, async (u) => ({
        url: u,
        title: '测试材料',
        text: '测试材料',
        truncated: false,
      })),
    )
    const doc = buildBuiltinDocument('content', true, issue)
    const run = await engine.execute(engine.createRun(doc.definition, issue))
    expect(run.status).toBe('failed')
    if (kind === 'missing_evidence')
      expect(run.nodes.facts?.failure).toMatchObject({ code: 'tool_error' })
    else
      expect(run.nodes.verify?.failure).toMatchObject({
        code: 'acceptance_failed',
        detail: { failureKind: kind },
      })
  }
  const unsupported = new MockLanguageModelV4({ doGenerate: answer('假资料') })
  const context: ExecutorContext = {
    runId: 'r',
    nodeId: 'f',
    attempt: 1,
    idempotencyKey: 'r:f',
    upstream: {},
    config: { tools: ['webSearch', 'webFetch'] },
    input: issue,
    signal: new AbortController().signal,
  }
  await expect(executeAgent(unsupported, context)).rejects.toMatchObject({
    failure: { code: 'tool_configuration' },
  })
  expect(unsupported.doGenerateCalls).toHaveLength(0)
})

it('事实闭环：已有来源的引用错误仅返工 Writer，缺证据停止；持续失败限两轮', async () => {
  for (const [model, expected, success] of [
    [fixture(true, 'https://fake.example/a', true), 2, true],
    [fixture(false), 1, false],
    [fixture(true, 'https://fake.example/a'), 3, false],
  ] as const) {
    const calls = networkFixture(expected !== 1)
    const store = new StudioStore(':memory:')
    let reads = 0
    const engine = new WorkflowEngine(
      createRegistry(model, async (u) => {
        reads++
        return { url: u, title: '测试材料', text: '测试材料', truncated: false }
      }),
      { store },
    )
    const service = new StudioService(store, engine, true)
    try {
      const first = service.startSnapshot(buildBuiltinDocument('content', true, issue), issue)
      for (let i = 0; i < 100; i++) {
        if (
          store.list().length === expected &&
          store.list().every((r) => ['succeeded', 'failed'].includes(r.status))
        )
          break
        await delay(15)
      }
      const versions = store.list()
      expect(versions).toHaveLength(expected)
      const latest = versions.find((r) => (r.rework?.round ?? 0) === expected - 1)!
      expect(latest.status).toBe(success ? 'succeeded' : 'failed')
      expect(reads).toBe(0)
      expect(calls).toHaveLength(expected === 1 ? 1 : 2)
      if (expected > 1) expect(latest.nodes.facts?.attempts).toBe(0)
      if (expected === 3)
        expect(() => service.rework(latest.id, 'revision', '继续')).toThrow(/上限/)
      service.recover()
      await delay(30)
      expect(store.list()).toHaveLength(expected)
      expect(store.read(first.id).status).toBe('failed')
    } finally {
      store.close()
    }
  }
})
it('Judge、嵌套 Task/Start 透传附件与未授权 Agent 不发送原始附件', async () => {
  const input = { task: '任务', attachments: [{ name: 'a.txt', text: 'private-attachment-body' }] }
  const model = new MockLanguageModelV4({
    doGenerate: answer(
      JSON.stringify({
        checks: [{ criterionId: 0, passed: true, reason: '完成', evidence: '任务' }],
      }),
    ),
  })
  const base: ExecutorContext = {
    runId: 'r',
    nodeId: 'j',
    attempt: 1,
    idempotencyKey: 'r:j',
    upstream: { start: { input } },
    config: { mode: 'judge', criteria: ['完成'], source: 'start' },
    input,
    signal: new AbortController().signal,
  }
  await executeVerify(base, model)
  expect(JSON.stringify(model.doGenerateCalls)).not.toContain('private-attachment-body')
  expect(JSON.stringify(model.doGenerateCalls)).toContain('a.txt')
  const agent = new MockLanguageModelV4({ doGenerate: answer('完成') })
  await executeAgent(agent, { ...base, input: '新任务', config: {} })
  expect(JSON.stringify(agent.doGenerateCalls)).not.toContain('private-attachment-body')
  expect(JSON.stringify(agent.doGenerateCalls)).toContain('status 为 unverified 的条目仅为搜索线索')
})

it('自由编排实时事实必须具有可审查的研究、撰写与验收边；纯文本不能越权', () => {
  const nodes = [
    { id: 'start', type: 'start', title: '开始', prompt: '', tools: [] },
    {
      id: 'facts',
      type: 'agent',
      title: '研究',
      prompt: '研究来源',
      tools: ['webSearch', 'webFetch'],
    },
    { id: 'writer', type: 'agent', title: '撰写', prompt: '撰写', tools: [] },
    { id: 'verify', type: 'verify', title: '验收', prompt: '', tools: [] },
    { id: 'end', type: 'end', title: '交付', prompt: '', tools: [] },
  ]
  const edges = [
    { from: 'start', to: 'facts' },
    { from: 'facts', to: 'writer' },
    { from: 'facts', to: 'verify' },
    { from: 'writer', to: 'verify' },
    { from: 'verify', to: 'end' },
  ]
  const plan = { name: '研究', nodes, edges }
  expect(
    buildGeneratedDocument(plan, '查找最新产品资料').definition.nodes.find((n) => n.id === 'verify')
      ?.config,
  ).toMatchObject({
    mode: 'judge',
    evidenceSource: 'facts',
    source: 'writer',
    rework: { target: 'writer', maxRounds: 2 },
  })
  expect(() =>
    buildGeneratedDocument(
      { ...plan, edges: edges.filter((e) => e.from !== 'facts' || e.to !== 'verify') },
      '查找最新产品资料',
    ),
  ).toThrow(/事实型/)
  const direct = {
    ...plan,
    nodes: plan.nodes.map((n) => (n.id === 'facts' ? { ...n, tools: ['webFetch'] } : n)),
  }
  expect(
    buildGeneratedDocument(direct, '总结 https://example.com/article').definition.nodes.find(
      (n) => n.id === 'verify',
    )?.config,
  ).toMatchObject({ evidenceSource: 'facts' })
  expect(() =>
    buildGeneratedDocument(
      { ...direct, edges: edges.filter((e) => e.from !== 'facts' || e.to !== 'verify') },
      '总结 https://example.com/article',
    ),
  ).toThrow(/事实型/)
  expect(() => buildGeneratedDocument(plan, '仅润色文本不联网')).toThrow(/未明确授权/)
})

it('软件与审查模板按明确需求启用工具，Reviewer 不借此获得权限', () => {
  const software = buildBuiltinDocument('software', true, '软件开发：查找最新技术文档并规划接口')
  expect(software.definition.nodes.find((n) => n.id === 'requirements')?.config).toMatchObject({
    tools: ['webSearch', 'webFetch'],
  })
  expect(software.definition.nodes.find((n) => n.id === 'verify')?.config).toMatchObject({
    evidenceSource: 'requirements',
    source: 'testing',
    rework: { target: 'testing', maxRounds: 2 },
  })
  const review = buildBuiltinDocument('review', false, '代码审查：const n=1')
  expect(review.definition.nodes.find((n) => n.id === 'materials')).toBeUndefined()
  expect(review.definition.nodes.find((n) => n.id === 'correctness')?.config).toMatchObject({
    tools: [],
  })
  expect(review.definition.nodes.find((n) => n.id === 'security')?.config).toMatchObject({
    tools: [],
  })
})

it('仅采信单一来源、未截断且和实际远程工具记录一致的摘录', async () => {
  const model = new MockLanguageModelV4({
    doGenerate: answer(
      JSON.stringify({
        checks: [{ criterionId: 0, passed: true, reason: '与摘录一致', evidence: '测试材料' }],
      }),
    ),
  })
  const evidence = [
    {
      url,
      title: '测试材料',
      status: 'extracted',
      summary: '测试材料',
      publishedAt: null,
      fetchedAt: new Date().toISOString(),
    },
  ]
  const record = {
    name: 'web_extractor',
    status: 'succeeded',
    output: { urls: [url], excerpt: '测试材料', truncated: false },
  }
  const base: ExecutorContext = {
    runId: 'r',
    nodeId: 'v',
    attempt: 1,
    idempotencyKey: 'r:v',
    input: issue,
    config: { mode: 'judge', criteria: ['实际证据'], source: 'writer', evidenceSource: 'facts' },
    executedUpstream: ['facts'],
    upstream: { writer: { text: '测试材料 ' + url }, facts: { evidence, toolResults: [record] } },
    signal: new AbortController().signal,
  }
  expect(await executeVerify(base, model)).toMatchObject({ passed: true })
  for (const toolResults of [
    [],
    [{ ...record, output: { ...record.output, urls: [url, 'https://example.com/other'] } }],
    [{ ...record, output: { ...record.output, truncated: true } }],
    [{ ...record, output: { ...record.output, excerpt: '不同正文' } }],
  ]) {
    await expect(
      executeVerify(
        { ...base, upstream: { ...base.upstream, facts: { evidence, toolResults } } },
        model,
      ),
    ).rejects.toMatchObject({
      failure: { detail: { failureKind: 'missing_evidence', modelCalled: false } },
    })
  }
  expect(model.doGenerateCalls).toHaveLength(1)
})

it('最终稿引用未核实的搜索线索时，返工原因指明网址与未核实状态', async () => {
  const lead = 'https://example.com/lead'
  const model = new MockLanguageModelV4({ doGenerate: answer('不应调用验收模型') })
  const now = new Date().toISOString()
  const evidence = [
    {
      url,
      title: '测试材料',
      status: 'extracted',
      summary: '测试材料',
      publishedAt: null,
      fetchedAt: now,
    },
    {
      url: lead,
      title: '搜索线索',
      status: 'unverified',
      summary: '搜索线索',
      publishedAt: null,
      fetchedAt: now,
    },
  ]
  const record = {
    name: 'web_extractor',
    status: 'succeeded',
    output: { urls: [url], excerpt: '测试材料', truncated: false },
  }
  const base: ExecutorContext = {
    runId: 'r',
    nodeId: 'v',
    attempt: 1,
    idempotencyKey: 'r:v',
    input: issue,
    config: { mode: 'judge', criteria: ['实际证据'], source: 'writer', evidenceSource: 'facts' },
    executedUpstream: ['facts'],
    upstream: {
      writer: { text: '测试材料 ' + url + '，另引用搜索线索 ' + lead },
      facts: { evidence, toolResults: [record] },
    },
    signal: new AbortController().signal,
  }
  for (const text of ['测试材料 ' + url + '，另引用搜索线索 ' + lead, lead, lead + '.']) {
    await expect(
      executeVerify({ ...base, upstream: { ...base.upstream, writer: { text } } }, model),
    ).rejects.toMatchObject({
      failure: {
        code: 'acceptance_failed',
        detail: {
          failureKind: 'format_error',
          modelCalled: false,
          checks: [{ reason: expect.stringMatching(/未核实.*https:\/\/example\.com\/lead/) }],
        },
      },
    })
  }
  const secret = 'https://example.com/lead?token=private-test-token'
  const longUrl = 'https://example.com/' + 'a'.repeat(500)
  for (const candidate of [secret, longUrl]) {
    const error = await executeVerify(
      { ...base, upstream: { ...base.upstream, writer: { text: candidate } } },
      model,
    ).catch((error: unknown) => error)
    const serialized = JSON.stringify(error)
    expect(serialized).not.toContain('private-test-token')
    expect(serialized).not.toContain(longUrl)
    expect(serialized).toContain('https://example.com/')
    expect(serialized).toContain('替换为实际已读取的来源')
  }
  await expect(
    executeVerify({ ...base, upstream: { ...base.upstream, writer: { text: url + '.' } } }, model),
  ).rejects.toMatchObject({
    failure: { detail: { failureKind: 'format_error', modelCalled: false } },
  })
  await expect(
    executeVerify(
      { ...base, upstream: { ...base.upstream, facts: { evidence, toolResults: [] } } },
      model,
    ),
  ).rejects.toMatchObject({
    failure: { detail: { failureKind: 'missing_evidence', modelCalled: false } },
  })
  expect(model.doGenerateCalls).toHaveLength(0)
})

it('仅真实回执中的完整延伸链接可独立标注，不作为事实证据', async () => {
  const detail = 'https://example.com/detail'
  const model = new MockLanguageModelV4({
    doGenerate: answer(
      JSON.stringify({
        checks: [{ criterionId: 0, passed: true, reason: '与摘录一致', evidence: '测试材料' }],
      }),
    ),
  })
  const summary = '测试材料，延伸链接 [详情](' + detail + ')'
  const extension = '延伸阅读（未实际读取）：[链接](' + detail + ')'
  const factual = '测试材料，来源 ' + url
  const writer = factual + '。\n' + extension
  const evidence = [
    {
      url,
      title: '测试材料',
      status: 'extracted',
      summary,
      publishedAt: null,
      fetchedAt: new Date().toISOString(),
    },
  ]
  const record = {
    name: 'web_extractor',
    status: 'succeeded',
    output: { urls: [url], excerpt: summary, truncated: false },
  }
  const base: ExecutorContext = {
    runId: 'r',
    nodeId: 'v',
    attempt: 1,
    idempotencyKey: 'r:v',
    input: issue,
    config: { mode: 'judge', criteria: ['实际证据'], source: 'writer', evidenceSource: 'facts' },
    executedUpstream: ['facts'],
    upstream: {
      writer: { text: writer },
      facts: { evidence, toolResults: [record] },
    },
    signal: new AbortController().signal,
  }
  expect(await executeVerify(base, model)).toMatchObject({ passed: true })
  const clipped = '测试材料'.padEnd(4000 - detail.length) + detail
  const partial = { ...evidence[0]!, summary: clipped }
  const shortened = {
    ...record,
    output: { urls: [url], excerpt: clipped, truncated: true, shortened: true, provider: 'tavily' },
  }
  const localFacts = (text: string) => ({
    evidence: [{ ...partial, summary: text.slice(0, 4000), status: 'verified' }],
    toolResults: [
      { name: 'read_webpage', status: 'succeeded', output: { url, text, truncated: false } },
    ],
  })
  await expect(
    executeVerify({ ...base, upstream: { ...base.upstream, facts: localFacts(clipped) } }, model),
  ).resolves.toMatchObject({ passed: true })
  // 真正读取的长正文（摘要截至 4000）仍可引用完整来源，摘要中有明确边界的链接仍可作为线索。
  const longText = summary + '正文'.repeat(2500)
  await expect(
    executeVerify({ ...base, upstream: { ...base.upstream, facts: localFacts(longText) } }, model),
  ).resolves.toMatchObject({ passed: true })
  const parenthesized = detail + '(a(b)c)'
  const bracketed = detail + '[part]'
  for (const target of [parenthesized, bracketed]) {
    // URL 中成对括号本身属于实际路径；明确 Markdown 外层括号不属于 URL。
    const text = '测试材料 [详情](' + target + ')'
    const facts = localFacts(text)
    await expect(
      executeVerify(
        {
          ...base,
          upstream: {
            facts,
            writer: { text: factual + '\n延伸阅读（未实际读取）：[链接](' + target + ')' },
          },
        },
        model,
      ),
    ).resolves.toMatchObject({ passed: true })
    const knownFacts = {
      evidence: [{ ...evidence[0]!, url: target, summary: '测试材料' }],
      toolResults: [
        { ...record, output: { urls: [target], excerpt: '测试材料', truncated: false } },
      ],
    }
    for (const source of [
      target + '。',
      '[实际来源](' + target + ')紧接正文',
      '[' + target + '](' + target + ')',
    ])
      await expect(
        executeVerify(
          { ...base, upstream: { facts: knownFacts, writer: { text: '测试材料 ' + source } } },
          model,
        ),
      ).resolves.toMatchObject({ passed: true })
  }
  for (const facts of [
    { evidence: [{ ...evidence[0]!, status: 'verified' }], toolResults: [] },
    {
      evidence: [{ ...evidence[0]!, status: 'verified' }],
      toolResults: [
        {
          name: 'read_webpage',
          status: 'succeeded',
          output: { url, text: '不同正文', truncated: false },
        },
      ],
    },
    {
      evidence: [{ ...evidence[0]!, status: 'verified' }],
      toolResults: [
        {
          name: 'read_webpage',
          status: 'succeeded',
          output: { url, text: summary, truncated: true },
        },
      ],
    },
    {
      evidence: [{ ...evidence[0]!, status: 'verified' }],
      toolResults: [
        {
          name: 'read_webpage',
          status: 'failed',
          output: { url, text: summary, truncated: false },
        },
      ],
    },
    {
      evidence: [{ ...evidence[0]!, status: 'verified' }],
      toolResults: [
        {
          name: 'read_webpage',
          status: 'succeeded',
          output: { url: 'https://example.com/other', text: summary, truncated: false },
        },
      ],
    },
    {
      evidence: [{ ...evidence[0]!, status: 'verified' }],
      toolResults: [
        {
          name: 'read_webpage',
          status: 'succeeded',
          output: { url, text: summary, truncated: false, provider: 'manual' },
        },
      ],
    },
  ])
    await expect(
      executeVerify({ ...base, upstream: { ...base.upstream, facts } }, model),
    ).rejects.toMatchObject({
      failure: { detail: { failureKind: 'missing_evidence', modelCalled: false } },
    })
  const calls = model.doGenerateCalls.length
  const rejected: ExecutorContext['upstream'][] = [
    { writer: { text: '测试材料，来源 ' + url + ' https://example.com/unknown' } },
    { writer: { text: factual + '，详情证实了事实：' + detail } },
    { writer: { text: factual + '\n' + extension + '，该链接已证实事实' } },
    { writer: { text: '测试材料\n' + extension } },
    { writer: { text: '测试材料\n延伸阅读（未实际读取）：[链接](' + url + ')' } },
    // 裸 URL 不能截成已知 URL 的前缀；来源及摘录一并检查。
    ...[')extra', ']extra', '(a(b)c)', '/suffix', '?page=2'].flatMap(
      (suffix): ExecutorContext['upstream'][] => [
        { writer: { text: factual + '\n延伸阅读（未实际读取）：' + detail + suffix } },
        { facts: localFacts('测试材料 ' + detail + suffix) },
        { writer: { text: '测试材料 ' + url + suffix + '\n' + extension } },
      ],
    ),
    { facts: localFacts('测试材料 [链接](' + detail + '(a(b))') },
    { facts: localFacts('测试材料 \\[详情](' + detail + ')extra') },
    { writer: { text: factual + '\n延伸阅读（未实际读取）：[链接](' + detail } },
    { writer: { text: '测试材料，延伸链接 [详情](' + detail + ')' } },
    {
      facts: {
        evidence: [...evidence, { ...partial, url: detail, status: 'unverified' }],
        toolResults: [record],
      },
    },
    { facts: { evidence: [partial], toolResults: [shortened] } },
    { facts: localFacts(clipped + '/123') },
    { facts: localFacts(detail + '(2026)') },
    { writer: { text: '测试材料，来源 ' + url + ' ' + detail + '(2026)' } },
  ]
  for (const override of rejected) {
    await expect(
      executeVerify({ ...base, upstream: { ...base.upstream, ...override } }, model),
    ).rejects.toMatchObject({
      failure: {
        code: 'acceptance_failed',
        detail: { failureKind: 'format_error', modelCalled: false },
      },
    })
  }
  expect(model.doGenerateCalls).toHaveLength(calls)
  const extensionEvidence = new MockLanguageModelV4({
    doGenerate: answer(
      JSON.stringify({
        checks: [
          { criterionId: 0, passed: true, reason: '不应引用延伸链接验证', evidence: detail },
        ],
      }),
    ),
  })
  await expect(executeVerify(base, extensionEvidence)).rejects.toMatchObject({
    failure: {
      code: 'invalid_output',
      detail: { issues: [{ criterionId: 0, issue: 'evidence_not_found' }] },
    },
  })
})

it('Tavily 事实模板明确授权远程提取；离线、附件和旧文档不会静默升级工具', () => {
  expect(taskTools(issue, true)).toEqual(['webSearch', 'webFetch'])
  expect(taskTools('仅润色小米汽车稿，不联网', true)).toEqual([])
  expect(taskTools('计算平均值', true)).toEqual(['calculator'])
  expect(taskTools('不联网计算平均值', true)).toEqual(['calculator'])
  expect(taskTools('粘贴 CSV 内容并计算平均值', true)).toEqual(['calculator'])
  const doc = buildBuiltinDocument('content', false, issue, true)
  expect(doc.definition.nodes.find((n) => n.id === 'facts')?.config).toMatchObject({
    tools: ['webSearch', 'webFetch'],
  })
  expect(
    doc.definition.nodes
      .filter((n) => n.executor === 'agent' && n.id !== 'facts')
      .every((n) => agentConfigSchema.parse(n.config).tools.length === 0),
  ).toBe(true)
  expect(doc.definition.nodes.find((n) => n.id === 'verify')?.config).toMatchObject({
    evidenceSource: 'facts',
    rework: { target: 'revision', maxRounds: 2 },
  })
  const manual = buildBuiltinDocument(
    'knowledge',
    false,
    { source: 'manual', text: '用户提供的原文', url },
    true,
  )
  expect(manual.definition.nodes.find((n) => n.id === 'read')?.executor).toBe('read-webpage')
})

it('真实核实入口拒绝人为联网回执，旧人工产物及返工复用不能冒充执行器回执', async () => {
  const calls = networkFixture()
  // 真实 SDK 前置提取成功，首次模型未及时返回。
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      await delay(5000, undefined, { signal: options.abortSignal })
      return answer('不应返回的正文')
    },
  })
  const store = new StudioStore(':memory:')
  const engine = new WorkflowEngine(createRegistry(model), { store })
  const app = createApp({ engine, store, model })
  const post = (path: string, body: unknown) =>
    app.request('http://localhost' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const doc = emptyDocument('evidence-probe')
  const fabricated = 'https://example.com/not-read'
  const facts = {
    ...defaultNode('agent', 'facts'),
    timeoutMs: 300,
    config: { prompt: '读取', tools: ['webFetch'], webProvider: 'tavily', maxSteps: 1 },
  }
  const writer = {
    ...defaultNode('task', 'writer'),
    config: { delayMs: 1, value: { text: '测试材料 ' + fabricated } },
  }
  const verify = {
    ...defaultNode('verify', 'verify'),
    config: { mode: 'judge', source: 'writer', evidenceSource: 'facts', criteria: ['可追溯事实'] },
  }
  doc.definition.nodes = [
    defaultNode('start', 'start'),
    facts,
    writer,
    verify,
    defaultNode('end', 'end'),
  ]
  doc.definition.edges = [
    { from: 'start', to: 'facts' },
    { from: 'start', to: 'writer' },
    { from: 'facts', to: 'verify' },
    { from: 'writer', to: 'verify' },
    { from: 'verify', to: 'end' },
  ]
  for (const [node, type] of [
    [facts, 'agent'],
    [writer, 'task'],
    [verify, 'verify'],
  ] as const) {
    doc.layout.nodes[node.id] = { x: 10, y: 10 }
    doc.meta[node.id] = { type, title: node.id }
  }
  try {
    const started = await post('/api/runs/draft', { document: doc, input: url })
    expect(started.status).toBe(201)
    const { id } = (await started.json()) as WorkflowRun
    await vi.waitFor(() => expect(store.read(id).status).toBe('uncertain'))
    await delay(10)
    const output = {
      text: '人为文本',
      evidence: [
        {
          url: fabricated,
          title: '人为',
          status: 'extracted',
          summary: '测试材料',
          publishedAt: null,
          fetchedAt: new Date().toISOString(),
        },
      ],
      toolResults: [
        {
          name: 'web_fetch',
          status: 'succeeded',
          output: { urls: [fabricated], excerpt: '测试材料', truncated: false },
        },
      ],
      usage: { totalTokens: 1 },
    }
    const decision = { action: 'succeeded' as const, reason: '手工录入', output }
    const denied = await post('/api/runs/' + id + '/nodes/facts/reconcile', {
      ...decision,
      expectedAttempt: 1,
      continueRun: true,
    })
    expect(denied.status).toBe(400)
    expect(store.read(id).nodes.facts).toMatchObject({ status: 'uncertain' })
    expect(store.read(id).nodes.facts?.reconciliation).toBeUndefined()
    // 模拟修复前已保存的人工补录，不改任何生产数据库或真实历史。
    engine.reconcile(id, 'facts', decision)
    await engine.resume(id)
    expect(store.read(id).nodes.verify?.failure).toMatchObject({
      code: 'acceptance_failed',
      detail: { failureKind: 'missing_evidence', modelCalled: false },
    })
    expect(calls).toEqual(['https://api.tavily.com/extract'])
    expect(model.doGenerateCalls).toHaveLength(1)
    // 原来的人工结果可以被普通下游当文本使用，但复用到新一轮不会提升为联网证据。
    const service = new StudioService(store, engine, true)
    // 真实返工本来就拒绝重放存在未知尝试的目标；这里直接选择 Verify，facts 只复用。
    const child = service.rework(id, 'verify', '重新验收')
    await vi.waitFor(() => expect(store.read(child.id).status).toBe('failed'))
    await delay(10)
    expect(store.read(child.id).nodes.verify?.failure).toMatchObject({
      code: 'acceptance_failed',
      detail: { failureKind: 'missing_evidence', modelCalled: false },
    })
    expect(model.doGenerateCalls).toHaveLength(1)
  } finally {
    store.close()
  }
})

it('明确拒绝搜索的模板任务不产生 Tavily 请求，已授权保存图的含义不变', async () => {
  const calls = networkFixture()
  const model = fixture(true)
  const store = new StudioStore(':memory:')
  const engine = new WorkflowEngine(createRegistry(model), { store })
  const app = createApp({ engine, store, model })
  try {
    for (const text of [
      '请不要搜索，撰写小米汽车公众号文章',
      '无需搜索：写一篇最新产品新闻',
      '不许检索，写公众号',
      '不要联网，搜索只是主题',
      "Don't search; write product news",
    ]) {
      expect(taskTools(text)).toEqual([])
    }
    expect(taskTools('搜索小米汽车近期公开新闻')).toEqual(['webSearch', 'webFetch'])
    expect(taskTools('不要搜索，计算平均值')).toEqual(['calculator'])
    const input = '请不要搜索，撰写小米汽车公众号文章'
    const started = await app.request('http://localhost/api/runs/template/content', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input }),
    })
    expect(started.status).toBe(201)
    const { id } = (await started.json()) as WorkflowRun
    await vi.waitFor(() => expect(store.read(id).status).toBe('succeeded'))
    await delay(10)
    expect(calls).toEqual([])
    expect(store.read(id).definition.nodes.some((n) => n.id === 'facts')).toBe(false)
    // 保存并运行显式授权的工作流不会被重新解释为自动推荐。
    const authorized = buildBuiltinDocument('content', false, issue, true)
    const saved = store.createDocument(authorized)
    const next = await app.request(
      'http://localhost/api/workflows/' + saved.definition.id + '/runs',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input: issue, version: saved.version }),
      },
    )
    expect(next.status).toBe(201)
    const nextId = ((await next.json()) as WorkflowRun).id
    await vi.waitFor(() => expect(store.read(nextId).status).toBe('succeeded'))
    await delay(10)
    expect(calls).toEqual(['https://api.tavily.com/search', 'https://api.tavily.com/extract'])
  } finally {
    store.close()
  }
})

it('超时与用户取消仅持久化已观测的工具回执和用量，不激活后续节点', async () => {
  for (const mode of ['timeout', 'cancel'] as const) {
    const fetchMock = vi.fn(async () =>
      Response.json({ results: [{ url, raw_content: '实际正文' }], usage: { credits: 1 } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        if (model.doGenerateCalls.length === 1)
          return {
            ...answer(''),
            content: [
              {
                type: 'tool-call' as const,
                toolCallId: 'c1',
                toolName: 'calculator',
                input: JSON.stringify({ operation: 'sum', values: [2, 3] }),
              },
            ],
            finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' },
          }
        await delay(5000, undefined, { signal: options.abortSignal })
        return answer('不应返回')
      },
    })
    const store = new StudioStore(':memory:')
    const engine = new WorkflowEngine(createRegistry(model), { store })
    try {
      const id = engine.createRun(
        {
          id: 'observed-interruption',
          nodes: [
            {
              id: 'facts',
              executor: 'agent',
              timeoutMs: mode === 'timeout' ? 500 : 4000,
              config: {
                prompt: '读取并计算',
                tools: ['webFetch', 'calculator'],
                webProvider: 'tavily',
                maxSteps: 2,
              },
            },
            { id: 'end', executor: 'end' },
          ],
          edges: [{ from: 'facts', to: 'end' }],
        },
        url,
      )
      const task = engine.execute(id)
      if (mode === 'cancel') {
        await vi.waitFor(() => expect(model.doGenerateCalls).toHaveLength(2))
        engine.cancel(id)
      }
      const run = await task
      const actual = store.read(id)
      expect(run.status).toBe('uncertain')
      expect(actual.nodes.facts).toMatchObject({ status: 'uncertain', attempts: 1 })
      expect(actual.nodes.facts?.output).toBeUndefined()
      expect(actual.nodes.end?.attempts).toBe(0)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      const failure = {
        code: mode === 'timeout' ? 'timeout' : 'cancelled',
        detail: {
          network: { extractRequests: 1, extractCredits: 1 },
          evidence: [expect.objectContaining({ url, status: 'extracted', summary: '实际正文' })],
          toolResults: [
            expect.objectContaining({ name: 'web_fetch', status: 'succeeded' }),
            expect.objectContaining({ name: 'calculator', status: 'succeeded' }),
          ],
          usage: { inputTokens: 2, outputTokens: 1, totalTokens: 3 },
          usagePartial: true,
        },
      }
      expect(actual.nodes.facts?.failure).toMatchObject(failure)
      expect(actual.nodes.facts?.attemptHistory?.[0]?.failure).toMatchObject(failure)
      expect(runUsage(actual)).toMatchObject({
        inputTokens: 2,
        outputTokens: 1,
        totalTokens: 3,
        partial: true,
      })
      expect(
        store.events(id).filter((e) => e.type === 'attempt_finished' && e.nodeId === 'facts'),
      ).toHaveLength(1)
      expect((await engine.resume(id)).status).toBe('uncertain')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally {
      store.close()
    }
  }
})
