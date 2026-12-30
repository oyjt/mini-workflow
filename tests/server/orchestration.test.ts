import { StudioStore } from '../../server/storage.ts'
import { describe, it, expect } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkflowEngine } from '../../src/engine.ts'
import { SQLiteStore } from '../../src/storage/sqlite.ts'
import { createRegistry } from '../../server/executors.ts'
import { checkAssertion, executeVerify } from '../../server/verify.ts'
import { buildTemplateDocument } from '../../server/ai.ts'
import { classifyTask, workflowTemplate } from '../../studio/templates.ts'
import { agentConfigSchema } from '../../studio/agent.ts'
import { validateDocument } from '../../studio/document.ts'
import { configuredModel, configuredModelIds } from '../../server/models.ts'
import { compileGraph } from '../../src/graph.ts'
import { runUsage, nodeDuration } from '../../web/src/lib/run-metrics.ts'
import type { JsonValue, WorkflowDefinition } from '../../src/types.ts'

const usage = {
  inputTokens: { total: 9, noCache: 9, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 3, text: 3, reasoning: undefined },
}
const answer = (text: string) => ({
  content: [{ type: 'text' as const, text }],
  finishReason: { unified: 'stop' as const, raw: 'stop' },
  usage,
  warnings: [],
})
const judge = (passed: boolean) =>
  new MockLanguageModelV4({
    doGenerate: answer(
      JSON.stringify({
        checks: [
          {
            criterionId: 0,
            passed,
            reason: passed ? '已引用正文' : '缺少来源',
            evidence: passed ? '正文' : '',
          },
        ],
      }),
    ),
  })
const definition = (config: JsonValue, approval = false): WorkflowDefinition => ({
  id: 'verify-flow',
  nodes: [
    {
      id: 'artifact',
      executor: 'task',
      idempotent: true,
      config: { delayMs: 1, value: { text: '正文' } },
    },
    { id: 'verify', executor: 'verify', config },
    ...(approval ? [{ id: 'approval', kind: 'approval' as const }] : []),
    { id: 'end', executor: 'end', idempotent: true },
  ],
  edges: [
    { from: 'artifact', to: 'verify' },
    ...(approval
      ? [
          { from: 'verify', to: 'approval' },
          { from: 'approval', to: 'end' },
        ]
      : [{ from: 'verify', to: 'end' }]),
  ],
})
const judgeConfig = { mode: 'judge', source: 'artifact', criteria: ['包含正文'] }
const assertConfig = {
  mode: 'assert',
  source: 'artifact',
  assertions: [{ label: '正文存在', path: ['text'], op: 'non_empty' }],
}

describe('确定性与结构化验收', () => {
  it('断言复用安全 JSON 路径，拒绝缺失、原型和不匹配，支持字符/列表与精确匹配', () => {
    const value = { text: '正文😊', list: ['a', 'b'], empty: ' ' }
    expect(
      checkAssertion(value, { label: '长度', path: ['text'], op: 'min_length', value: 3 }).passed,
    ).toBe(true)
    expect(
      checkAssertion(value, { label: '长度', path: ['text'], op: 'max_length', value: 2 }).passed,
    ).toBe(false)
    expect(
      checkAssertion(value, { label: '包含', path: ['list'], op: 'contains', value: 'b' }).passed,
    ).toBe(true)
    expect(checkAssertion(value, { label: '空白', path: ['empty'], op: 'non_empty' }).passed).toBe(
      false,
    )
    expect(checkAssertion(value, { label: '缺失', path: ['missing'], op: 'exists' }).passed).toBe(
      false,
    )
    expect(checkAssertion(value, { label: '原型', path: ['__proto__'], op: 'exists' }).passed).toBe(
      false,
    )
  })
  it('确定性断言不调用模型；失败阻断依赖并保留结构化逐项结果', async () => {
    const engine = new WorkflowEngine(createRegistry(null))
    const pass = await engine.execute(engine.createRun(definition(assertConfig)))
    expect(pass.status).toBe('succeeded')
    expect(pass.nodes.verify?.output).toMatchObject({ mode: 'assert', passed: true })
    const fail = await engine.execute(
      engine.createRun(
        definition({
          mode: 'assert',
          source: 'artifact',
          assertions: [{ label: '数字', path: ['count'], op: 'exists' }],
        }),
      ),
    )
    expect(fail.status).toBe('failed')
    expect(fail.nodes.verify?.failure).toMatchObject({
      code: 'acceptance_failed',
      detail: { passed: false, checks: [{ criterion: '数字', passed: false }] },
    })
    expect(fail.nodes.verify?.attemptHistory?.[0]?.failure).toEqual(fail.nodes.verify?.failure)
    expect(fail.nodes.end?.status).toBe('skipped')
    expect(fail.nodes.verify?.output).toBeUndefined()
  })
  it('Judge 通过并在 SQLite 重开后原子恢复批准；真实用量只统计一次', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mw-judge-'))
    const path = join(dir, 'run.sqlite')
    let store = new SQLiteStore(path)
    const model = judge(true)
    try {
      let engine = new WorkflowEngine(createRegistry(model), { store })
      const id = engine.createRun(definition(judgeConfig, true))
      const waited = await engine.execute(id)
      expect(waited.status).toBe('waiting_approval')
      expect(waited.nodes.verify?.output).toMatchObject({
        passed: true,
        usage: { totalTokens: 12 },
      })
      expect(nodeDuration(waited.nodes.verify!)).toBeGreaterThanOrEqual(0)
      store.close()
      store = new SQLiteStore(path)
      engine = new WorkflowEngine(createRegistry(model), { store })
      engine.approve(id, 'approval', { approved: true })
      engine.approve(id, 'approval', { approved: true })
      const resumed = await engine.resume(id)
      expect(resumed.status).toBe('succeeded')
      expect(model.doGenerateCalls).toHaveLength(1)
      expect(runUsage(resumed)).toMatchObject({ totalTokens: 12, attempts: 1 })
    } finally {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it.each([
    ['验收失败', 'acceptance_failed', judge(false)],
    ['JSON 错误', 'invalid_output', new MockLanguageModelV4({ doGenerate: answer('bad json') })],
    [
      '伪造引用',
      'invalid_output',
      new MockLanguageModelV4({
        doGenerate: answer(
          JSON.stringify({
            checks: [
              { criterionId: 0, passed: true, reason: '不存在的证据', evidence: '虚构内容' },
            ],
          }),
        ),
      }),
    ],
    [
      '缺失编号',
      'invalid_output',
      new MockLanguageModelV4({
        doGenerate: answer(
          JSON.stringify({
            checks: [{ criterionId: 1, passed: true, reason: '编号不符', evidence: '正文' }],
          }),
        ),
      }),
    ],
    [
      '代码块内 JSON 不符合 Schema',
      'invalid_output',
      new MockLanguageModelV4({
        doGenerate: answer('说明\n```json\n{"checks":[]}\n```'),
      }),
    ],
    [
      '网络故障',
      'model_error',
      new MockLanguageModelV4({
        doGenerate: async () => {
          throw Error('secret-provider-key')
        },
      }),
    ],
  ])('%s 与其他错误区分，禁止下游审批', async (_name, code, model) => {
    const engine = new WorkflowEngine(createRegistry(model))
    const run = await engine.execute(engine.createRun(definition(judgeConfig, true)))
    expect(run.status).toBe('failed')
    expect(run.nodes.verify?.failure?.code).toBe(code)
    expect(run.nodes.approval?.status).toBe('skipped')
    expect(run.nodes.end?.status).toBe('skipped')
    expect(JSON.stringify(run)).not.toContain('secret-provider-key')
    if (code === 'acceptance_failed') expect(runUsage(run).totalTokens).toBe(12)
  })
  it('Judge 接受较长连续证据并记录结构化失败详情', async () => {
    const longEvidence = '证据'.repeat(2000)
    const context = {
      runId: 'r',
      nodeId: 'verify',
      attempt: 1,
      idempotencyKey: 'r:verify',
      input: { task: '检查' },
      upstream: { a: { text: longEvidence + '尾' } },
      config: { mode: 'judge', source: 'a', criteria: ['事实'] },
      signal: new AbortController().signal,
    }
    const check = {
      criterionId: 0,
      passed: true,
      reason: '理'.repeat(1000),
      evidence: longEvidence,
    }
    const verifyText = (text: string) =>
      executeVerify(context, new MockLanguageModelV4({ doGenerate: answer(text) }))
    const verify = (output: unknown) => verifyText(JSON.stringify(output))
    await expect(verify({ checks: [check] })).resolves.toMatchObject({ passed: true })
    await expect(
      verify({ checks: [{ ...check, evidence: longEvidence + '尾' }] }),
    ).rejects.toMatchObject({
      failure: {
        code: 'invalid_output',
        detail: { outputIssues: [{ path: 'checks.0.evidence', code: 'too_big' }] },
      },
    })
    await expect(
      verify({ checks: [{ ...check, reason: '理'.repeat(1001) }] }),
    ).rejects.toMatchObject({
      failure: {
        code: 'invalid_output',
        detail: { outputIssues: [{ path: 'checks.0.reason', code: 'too_big' }] },
      },
    })
    for (const output of [
      { checks: { 0: check }, summary: '附带说明', passed: true },
      { checks: check },
      [check],
      check,
      { 0: check },
      { checks: JSON.stringify(check) },
      { checks: JSON.stringify([check]) },
    ]) {
      await expect.soft(verify(output)).resolves.toMatchObject({ passed: true })
    }
    const pass = { ...check, reason: '通过', evidence: '证据' }
    const fail = { ...pass, passed: false, reason: '不通过', evidence: '' }
    const passJson = JSON.stringify({ checks: [pass] })
    const failJson = JSON.stringify({ checks: [fail] })
    const verifyTwo = (text: string) =>
      executeVerify(
        { ...context, config: { ...context.config, criteria: ['事实', '第二项'] } },
        new MockLanguageModelV4({ doGenerate: answer(text) }),
      )
    const twoChecks = [pass, { ...pass, criterionId: 1 }]
    await expect(
      verifyTwo('```json\n' + JSON.stringify(twoChecks) + '\n```'),
    ).resolves.toMatchObject({
      passed: true,
      checks: [{ criterion: '事实' }, { criterion: '第二项' }],
    })
    await expect(verify({ checks: [fail], passed: false })).rejects.toMatchObject({
      failure: { code: 'acceptance_failed' },
    })
    for (const text of [
      passJson + '\n' + failJson,
      JSON.stringify([pass]) + '\n' + JSON.stringify([fail]),
      '```json\n' + passJson + '\n```\n```json\n' + failJson + '\n```',
      '另一个结论：' + failJson + '\n```json\n' + passJson + '\n```',
      JSON.stringify({ checks: [pass], passed: false }),
      JSON.stringify({ checks: [fail], passed: true }),
      JSON.stringify({ checks: [pass], passed: 'true' }),
      JSON.stringify({ checks: [pass], unknown: 'secret-provider-key' }),
      JSON.stringify({ ...pass, unknown: 'secret-provider-key' }),
      JSON.stringify({ checks: { 1: pass } }),
      JSON.stringify({ checks: { invalid: pass } }),
      JSON.stringify({ checks: { checks: [pass] } }),
      JSON.stringify({ checks: [[pass]] }),
      '{"checks":[' +
        JSON.stringify(pass).replace('"passed":true', '"passed":false,"passed":true') +
        ']}',
      '{"checks":[' + JSON.stringify(pass) + '],"passed":false,"\\u0070assed":true}',
      JSON.stringify({ checks: [{ ...pass, evidence: 'fabricated string' }] }),
      JSON.stringify({ checks: [{ ...pass, evidence: '' }] }),
    ]) {
      const result = await verifyText(text).catch((error) => error)
      expect(result).toMatchObject({ failure: { code: 'invalid_output' } })
      expect(JSON.stringify(result)).not.toContain('secret-provider-key')
    }
    for (const checks of [[pass], [pass, pass], [pass, { ...pass, criterionId: 3 }]])
      await expect(verifyTwo(JSON.stringify(checks))).rejects.toMatchObject({
        failure: { code: 'invalid_output' },
      })
    await expect(verify({ checks: [{ ...check, evidence: 123 }] })).rejects.toMatchObject({
      failure: {
        code: 'invalid_output',
        detail: {
          outputIssues: [{ path: 'checks.0.evidence', code: 'invalid_type' }],
          outputLength: expect.any(Number),
        },
      },
    })
  })
  it('Judge 接受连续原文与首尾空白，拒绝省略否定上下文、虚构及字段名', async () => {
    const context = {
      runId: 'r',
      nodeId: 'verify',
      attempt: 1,
      idempotencyKey: 'r:verify',
      input: { task: '检查' },
      upstream: { a: { text: '第一段事实\n中间说明\n测试未通过\n第二段反证' } },
      config: { mode: 'judge', source: 'a', criteria: ['事实', '反证'] },
      signal: new AbortController().signal,
    }
    const model = (evidence: string) =>
      new MockLanguageModelV4({
        doGenerate: answer(
          JSON.stringify({
            checks: [
              {
                criterionId: 0,
                passed: true,
                reason: '事实',
                evidence: '  第一段事实\n中间说明  ',
              },
              { criterionId: 1, passed: true, reason: '反证', evidence },
            ],
          }),
        ),
      })
    await expect(executeVerify(context, model('中间说明'))).resolves.toMatchObject({ passed: true })
    for (const citation of [
      '中间说明\n虚构内容',
      '测试\n通过',
      'text',
      '第一段事实\n第二段反证',
      '中间说明\n第二段反证',
      '第二段反证\n第一段事实',
    ]) {
      await expect(executeVerify(context, model(citation))).rejects.toMatchObject({
        message: expect.stringContaining('验收模型未逐项返回'),
        failure: {
          code: 'invalid_output',
          detail: { issues: [{ criterionId: 1, issue: 'evidence_not_found' }] },
        },
      })
    }
  })
  it('Judge 兼容忽略结构化输出的模型并传递推理配置', async () => {
    const previousEffort = process.env.AI_REASONING_EFFORT
    const previousTokens = process.env.AI_MAX_OUTPUT_TOKENS
    process.env.AI_REASONING_EFFORT = 'low'
    process.env.AI_MAX_OUTPUT_TOKENS = '9000'
    try {
      const body = JSON.stringify({
        checks: [{ criterionId: 0, passed: true, reason: '已引用正文', evidence: '正文' }],
      })
      const model = new MockLanguageModelV4({
        doGenerate: answer('验收结论如下\n```json\n' + body + '\n```'),
      })
      const engine = new WorkflowEngine(createRegistry(model))
      const run = await engine.execute(engine.createRun(definition(judgeConfig)))
      expect(run.status).toBe('succeeded')
      expect(run.nodes.verify?.output).toMatchObject({ mode: 'judge', passed: true })
      expect(model.doGenerateCalls[0]).toMatchObject({
        maxOutputTokens: 9000,
        providerOptions: { anthropic: {} },
      })
    } finally {
      if (previousEffort === undefined) delete process.env.AI_REASONING_EFFORT
      else process.env.AI_REASONING_EFFORT = previousEffort
      if (previousTokens === undefined) delete process.env.AI_MAX_OUTPUT_TOKENS
      else process.env.AI_MAX_OUTPUT_TOKENS = previousTokens
    }
  })
  it('Judge 节点输出预算覆盖及自动模式按实际请求传递', async () => {
    for (const [limit, expected] of [
      [65536, 65536],
      [null, undefined],
    ] as const) {
      const model = judge(true)
      const engine = new WorkflowEngine(createRegistry(model))
      const run = await engine.execute(
        engine.createRun(definition({ ...judgeConfig, maxOutputTokens: limit })),
      )
      expect(run.status).toBe('succeeded')
      expect(model.doGenerateCalls[0]?.maxOutputTokens).toBe(expected)
    }
  })
  it('Judge 取消传播 AbortSignal，不能接受迟到成功或进入审批', async () => {
    let entered!: () => void
    const ready = new Promise<void>((r) => {
      entered = r
    })
    const model = new MockLanguageModelV4({
      doGenerate: async ({ abortSignal }) => {
        entered()
        await delay(10000, undefined, { signal: abortSignal })
        return answer(
          JSON.stringify({
            checks: [{ criterionId: 0, passed: true, reason: '通过', evidence: '正文' }],
          }),
        )
      },
    })
    const engine = new WorkflowEngine(createRegistry(model))
    const id = engine.createRun(definition(judgeConfig, true))
    const running = engine.execute(id)
    await ready
    engine.cancel(id)
    const cancelled = await running
    expect(cancelled.cancelRequested).toBe(true)
    expect(['cancelled', 'uncertain']).toContain(cancelled.status)
    expect(cancelled.nodes.verify?.status).not.toBe('succeeded')
    expect(cancelled.nodes.approval?.status).toBe('cancelled')
  })
})

describe('角色、技能、模型与模板', () => {
  it('Reviewer 独立调用指定模型，角色技能系统提示进入真实 SDK，且不能获得网页工具', async () => {
    const defaultModel = new MockLanguageModelV4({ doGenerate: answer('默认产物') })
    const reviewerModel = new MockLanguageModelV4({
      modelId: 'review-model',
      doGenerate: answer('独立审查结论'),
    })
    const engine = new WorkflowEngine(
      createRegistry(defaultModel, undefined, (id) =>
        id === 'review-model' ? reviewerModel : undefined,
      ),
    )
    const run = await engine.execute(
      engine.createRun(
        {
          id: 'review',
          nodes: [
            {
              id: 'reviewer',
              executor: 'agent',
              config: {
                role: 'reviewer',
                skills: ['code-review'],
                systemPrompt: '特别检查边界',
                model: 'review-model',
                prompt: '检查输入',
              },
            },
          ],
          edges: [],
        },
        '输入差异',
      ),
    )
    expect(run.status).toBe('succeeded')
    expect(defaultModel.doGenerateCalls).toHaveLength(0)
    expect(reviewerModel.doGenerateCalls).toHaveLength(1)
    const prompt = JSON.stringify(reviewerModel.doGenerateCalls[0]?.prompt)
    expect(prompt).toContain('独立审查')
    expect(prompt).toContain('特别检查边界')
    expect(prompt).toContain('安全和可维护性')
    expect(reviewerModel.doGenerateCalls[0]?.tools ?? []).toHaveLength(0)
    expect(run.nodes.reviewer?.output).toMatchObject({
      model: 'review-model',
      role: 'reviewer',
      usage: { totalTokens: 12 },
    })
    expect(agentConfigSchema.safeParse({ role: 'reviewer', allowReadWebpage: true }).success).toBe(
      false,
    )
    const invalid = await engine.execute(
      engine.createRun({
        id: 'bad-model',
        nodes: [{ id: 'one', executor: 'agent', config: { model: 'unknown' } }],
        edges: [],
      }),
    )
    expect(invalid.nodes.one?.failure?.code).toBe('model_configuration')
    expect(defaultModel.doGenerateCalls).toHaveLength(0)
    expect(reviewerModel.doGenerateCalls).toHaveLength(1)
    const env = {
      AI_MODEL: 'm1',
      AI_MODEL_OPTIONS: 'm2, m1',
      AI_BASE_URL: 'http://localhost/v1',
      AI_API_KEY: 'not-exposed',
    }
    expect(configuredModelIds(env)).toEqual(['m1', 'm2'])
    expect(configuredModel(env, 'unknown')).toBeUndefined()
  })
  it('六类模板分类、精确节点 ID、合法 DAG、验收与审批结构不可由模型篡改', () => {
    const prompts = {
      software: '软件研发前后端',
      knowledge: '知识收集 https://example.com/article',
      review: '代码审查',
      content: '内容生产',
      research: '深度研究',
      evaluation: '技术方案评估',
    } as const
    for (const [category, prompt] of Object.entries(prompts))
      expect(classifyTask(prompt)).toBe(category)
    expect(classifyTask('未知任务', 'review')).toBe('review')
    expect(classifyTask('你好，请安排我的行程')).toBe('custom')
    expect(classifyTask('知识检索与泛研究')).not.toBe('knowledge')
    expect(classifyTask('research recent trends')).toBe('research')
    expect(classifyTask('撰写一篇 article')).toBe('content')
    for (const category of [
      'software',
      'knowledge',
      'review',
      'content',
      'research',
      'evaluation',
    ] as const) {
      const t = workflowTemplate(category)
      const agents = t.nodes
        .filter((n) => n.meta.type === 'agent')
        .map((n) => ({ id: n.definition.id, title: n.meta.title, prompt: '明确完成职责' }))
      const doc = buildTemplateDocument(category, { name: '定制流程', agents })
      expect(() => validateDocument(doc)).not.toThrow()
      expect(() => compileGraph(doc.definition)).not.toThrow()
      expect(doc.definition.nodes.some((n) => n.executor === 'verify')).toBe(true)
      expect(doc.definition.edges).toEqual(t.edges)
      if (category === 'software')
        expect(doc.definition.nodes.some((n) => n.kind === 'approval')).toBe(true)
      expect(() =>
        buildTemplateDocument(category, { name: '篡改', agents: agents.slice(1) }),
      ).toThrow()
    }
  })
})

it('Agent 后续模型请求失败仍保留已完成 step 的真实用量，并标记部分未知', async () => {
  let calls = 0
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      if (calls++ > 0) throw Error('provider disconnected')
      return {
        content: [{ type: 'tool-call', toolCallId: 'read', toolName: 'read_webpage', input: '{}' }],
        finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
        usage,
        warnings: [],
      }
    },
  })
  const engine = new WorkflowEngine(
    createRegistry(model, async (url) => ({ url, title: '文章', text: '正文', truncated: false })),
  )
  const run = await engine.execute(
    engine.createRun(
      {
        id: 'partial',
        nodes: [
          {
            id: 'agent',
            executor: 'agent',
            config: { allowReadWebpage: true, prompt: '阅读并总结' },
          },
        ],
        edges: [],
      },
      'https://example.com/article',
    ),
  )
  expect(run.status).toBe('failed')
  expect(run.nodes.agent?.failure).toMatchObject({
    code: 'model_error',
    detail: { usagePartial: true, usage: { totalTokens: 12 } },
  })
  expect(runUsage(run)).toMatchObject({ totalTokens: 12, partial: true })
  const summaryStore = new StudioStore(':memory:')
  try {
    summaryStore.create(run)
    expect(summaryStore.runSummaryPage({ page: 1, pageSize: 5 }).items[0]?.usage).toEqual(
      runUsage(run),
    )
  } finally {
    summaryStore.close()
  }
})
