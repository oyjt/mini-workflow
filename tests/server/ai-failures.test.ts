import { describe, it, expect } from 'vitest'
import { APICallError } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../../server/app.ts'
import { createRegistry } from '../../server/executors.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { UncertainExecutionError } from '../../src/retry.ts'
import { defaultNode } from '../../studio/document.ts'
import { StudioStore } from '../../server/storage.ts'
import { WebpageError } from '../../server/webpage.ts'
import type { WorkflowDefinition } from '../../src/types.ts'

const secret = 'test-secret-Authorization-Bearer-provider-response'
const usage = {
  inputTokens: { total: 9, noCache: 9, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 3, text: 3, reasoning: undefined },
}
const answer = (text: string, finish: 'stop' | 'length' | 'error' = 'stop') => ({
  content: [{ type: 'text' as const, text }],
  finishReason: { unified: finish, raw: finish },
  usage,
  warnings: [],
})
const broken = () => {
  const error = new Error(secret)
  error.name = secret
  throw error
}
async function generate(model: MockLanguageModelV4 | null) {
  const store = new StudioStore(':memory:')
  const app = createApp({
    store,
    engine: new WorkflowEngine(createRegistry(model), { store }),
    model,
  })
  try {
    const response = await app.request('http://localhost/api/workflows/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: '设计自定义工作流', category: 'custom' }),
    })
    const body = await response.json()
    expect(store.listDocuments()).toHaveLength(0)
    expect(store.list()).toHaveLength(0)
    expect(JSON.stringify(body)).not.toContain(secret)
    return { status: response.status, body }
  } finally {
    store.close()
  }
}
const flow = (executor: 'agent' | 'verify' | 'effect', timeoutMs?: number): WorkflowDefinition => ({
  id: 'failure-flow',
  nodes: [
    {
      id: 'artifact',
      executor: 'task',
      idempotent: true,
      config: { value: { text: '正文' }, delayMs: 0 },
    },
    {
      id: 'model',
      executor,
      ...(timeoutMs ? { timeoutMs } : {}),
      config:
        executor === 'agent'
          ? { prompt: '输出实际结果' }
          : { mode: 'judge', criteria: ['包含正文'], source: 'artifact' },
    },
    { id: 'end', executor: 'end', idempotent: true },
  ],
  edges: [
    { from: 'artifact', to: 'model' },
    { from: 'model', to: 'end' },
  ],
})
describe('AI 生成及节点安全错误协议', () => {
  it('新建 Agent 和 Verify 默认五分钟，不自动改变旧冻结节点', () => {
    expect(defaultNode('agent', 'a').timeoutMs).toBe(300_000)
    expect(defaultNode('verify', 'v').timeoutMs).toBe(300_000)
  })

  it('显式核实安全继续：等待全部未知节点，拒绝迟到授权，不重跑成功节点', async () => {
    const store = new StudioStore(':memory:')
    try {
      const calls: string[] = []
      const registry = createRegistry(null).register('effect', (context) => {
        calls.push(context.nodeId + ':' + context.attempt)
        if (
          (context.nodeId === 'a' && context.attempt < 3) ||
          (context.nodeId === 'b' && context.attempt === 1)
        )
          throw new UncertainExecutionError('未收到回执')
        return context.nodeId
      })
      const engine = new WorkflowEngine(registry, { store })
      const app = createApp({ store, engine, model: null })
      const id = engine.createRun({
        id: 'continue-reconcile',
        nodes: [
          { id: 'prep', executor: 'effect', idempotent: true },
          { id: 'a', executor: 'effect', timeoutMs: 120_000 },
          { id: 'b', executor: 'effect' },
          { id: 'end', executor: 'end' },
        ],
        edges: [
          { from: 'prep', to: 'a' },
          { from: 'prep', to: 'b' },
          { from: 'a', to: 'end' },
          { from: 'b', to: 'end' },
        ],
      })
      const initial = await engine.execute(id)
      expect(initial.status).toBe('uncertain')
      const retry = (node: string, expectedAttempt: number) =>
        app.request('http://localhost/api/runs/' + id + '/nodes/' + node + '/reconcile', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'retry',
            reason: '用户授权本次重试',
            expectedAttempt,
            continueRun: true,
          }),
        })
      expect((await retry('a', 1)).status).toBe(200)
      expect(engine.getRun(id).status).toBe('uncertain')
      expect(engine.getRun(id).nodes.a?.status).toBe('ready')
      expect((await retry('a', 1)).status).toBe(200)
      expect(calls.filter((call) => call.startsWith('a:'))).toEqual(['a:1'])
      expect((await retry('b', 1)).status).toBe(200)
      await expect.poll(() => engine.getRun(id).nodes.a?.status).toBe('uncertain')
      expect(engine.getRun(id).nodes.a?.attempts).toBe(2)
      expect(engine.getRun(id).status).toBe('uncertain')
      expect((await retry('a', 1)).status).toBe(409)
      expect(engine.getRun(id).nodes.a?.attempts).toBe(2)
      expect((await retry('a', 2)).status).toBe(200)
      await expect.poll(() => engine.getRun(id).status).toBe('succeeded')
      const finished = engine.getRun(id)
      expect(finished.nodes.prep).toEqual(initial.nodes.prep)
      expect(finished.definition).toEqual(initial.definition)
      expect(finished.nodes.a?.attemptHistory?.map((item) => item.status)).toEqual([
        'uncertain',
        'uncertain',
        'succeeded',
      ])
      expect(calls.filter((item) => item.startsWith('a:'))).toEqual(['a:1', 'a:2', 'a:3'])
    } finally {
      store.close()
    }
  })

  it('主动暂停、等待人工审批和取消时，核实重试不越过安全边界', async () => {
    for (const condition of ['pause', 'approval', 'cancel'] as const) {
      const store = new StudioStore(':memory:')
      try {
        let release!: () => void
        let started!: () => void
        const entered = new Promise<void>((resolve) => {
          started = resolve
        })
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        const registry = createRegistry(null).register('effect', async (context) => {
          if (context.attempt === 1) {
            started()
            await gate
            throw new UncertainExecutionError('未收到回执')
          }
          return '重试完成'
        })
        const engine = new WorkflowEngine(registry, { store })
        const app = createApp({ store, engine, model: null })
        const id = engine.createRun({
          id: 'blocked-continue',
          nodes: [
            { id: 'effect', executor: 'effect' },
            ...(condition === 'approval' ? [{ id: 'approval', kind: 'approval' as const }] : []),
          ],
          edges: [],
        })
        const running = engine.execute(id)
        await entered
        if (condition === 'pause') engine.pause(id)
        release()
        expect((await running).status).toBe('uncertain')
        if (condition === 'cancel') engine.cancel(id)
        const submit = (decision: Record<string, unknown>) =>
          app.request('http://localhost/api/runs/' + id + '/nodes/effect/reconcile', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              reason: '用户明确决定',
              expectedAttempt: 1,
              continueRun: true,
              ...decision,
            }),
          })
        const response = await submit({ action: 'retry' })
        if (condition === 'cancel') {
          expect(response.status).toBe(400)
          expect((await submit({ action: 'failed', error: '按失败处理' })).status).toBe(200)
          expect(engine.getRun(id).status).toBe('cancelled')
        } else {
          expect(response.status).toBe(200)
          expect(engine.getRun(id).status).toBe('paused')
          expect(engine.getRun(id).nodes.effect?.status).toBe('ready')
          if (condition === 'approval')
            expect(engine.getRun(id).nodes.approval?.status).toBe('waiting_approval')
        }
        expect(engine.getRun(id).nodes.effect?.attempts).toBe(1)
      } finally {
        store.close()
      }
    }
  })

  it('人工核实拒绝空输出和激活分支缺失的字段，保留待核实状态', async () => {
    const store = new StudioStore(':memory:')
    try {
      const model = new MockLanguageModelV4({
        doGenerate: async (options) => {
          await delay(1000, undefined, { signal: options.abortSignal })
          return answer('正文')
        },
      })
      const engine = new WorkflowEngine(createRegistry(model), { store })
      const app = createApp({ store, engine, model })
      const definition = flow('agent', 25)
      definition.nodes.find((n) => n.id === 'model')!.config = {
        outputFields: [{ name: 'use', description: '是否启用分支' }],
      }
      definition.nodes.push({
        id: 'report',
        executor: 'agent',
        config: {
          bindings: [{ name: 'body', source: 'upstream', nodeId: 'model', path: ['evidence'] }],
        },
      })
      definition.edges.push({
        from: 'model',
        to: 'report',
        when: { op: 'eq', path: ['structured', 'use'], value: 'yes' },
      })
      const id = engine.createRun(definition)
      expect((await engine.execute(id)).status).toBe('uncertain')
      const submit = (output: unknown) =>
        app.request('http://localhost/api/runs/' + id + '/nodes/model/reconcile', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'succeeded',
            reason: '已核实',
            output,
            expectedAttempt: 1,
          }),
        })
      for (const output of [null, { text: '真实正文', structured: { use: 'yes' } }]) {
        expect((await submit(output)).status).toBe(400)
        expect(engine.getRun(id).nodes.model?.status).toBe('uncertain')
      }
      expect((await submit({ text: '真实正文', structured: { use: 'no' } })).status).toBe(200)
      expect(engine.getRun(id).nodes.model?.status).toBe('succeeded')
    } finally {
      store.close()
    }
  })
  it('等待另一前驱时也校验可能激活的三种汇合，真实恢复不丢失依赖', async () => {
    for (const join of ['all_success', 'all_done', 'none_failed_min_one_success'] as const) {
      const store = new StudioStore(':memory:')
      try {
        const model = new MockLanguageModelV4({
          doGenerate: async (options) => {
            if (JSON.stringify(options.prompt).includes('待核实源')) {
              await delay(1000, undefined, { signal: options.abortSignal })
            }
            return answer('恢复后的真实产物')
          },
        })
        const registry = createRegistry(model).register('effect', () => {
          throw new UncertainExecutionError('回执丢失')
        })
        const engine = new WorkflowEngine(registry, { store })
        const app = createApp({ store, engine, model })
        const definition = flow('effect', 25)
        definition.nodes.push(
          { id: 'other', kind: 'approval' },
          {
            id: 'report',
            executor: 'agent',
            join,
            config: {
              prompt: '总结正文',
              bindings: [{ name: 'facts', source: 'upstream', nodeId: 'model', path: ['facts'] }],
            },
          },
        )
        definition.edges.push({ from: 'model', to: 'report' }, { from: 'other', to: 'report' })
        const id = engine.createRun(definition)
        const initial = await engine.execute(id)
        expect(initial.status).toBe('uncertain')
        expect(initial.nodes.other?.status).toBe('waiting_approval')
        const submit = (output: unknown) =>
          app.request('http://localhost/api/runs/' + id + '/nodes/model/reconcile', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              action: 'succeeded',
              reason: '已核实',
              output,
              expectedAttempt: 1,
            }),
          })
        expect((await submit({ text: '真实正文' })).status).toBe(400)
        expect(engine.getRun(id).nodes.model?.status).toBe('uncertain')
        expect((await submit({ text: '真实正文', facts: [] })).status).toBe(200)
        engine.approve(id, 'other', { approved: true })
        const done = await engine.resume(id)
        expect(done.status).toBe('succeeded')
        expect(done.nodes.report?.status).toBe('succeeded')
      } finally {
        store.close()
      }
    }
  })
  it('普通任务核实允许 null 与根路径绑定，已确定跳过的汇合不要求字段', async () => {
    const store = new StudioStore(':memory:')
    try {
      const model = new MockLanguageModelV4({ doGenerate: answer('收到根值') })
      const registry = createRegistry(model).register('effect', () => {
        throw new UncertainExecutionError('回执丢失')
      })
      const engine = new WorkflowEngine(registry, { store })
      const app = createApp({ store, engine, model })
      const submit = (id: string, output: unknown) =>
        app.request('http://localhost/api/runs/' + id + '/nodes/source/reconcile', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'succeeded',
            reason: '已核实实际空值',
            output,
            expectedAttempt: 1,
          }),
        })
      const id = engine.createRun({
        id: 'null-flow',
        nodes: [
          { id: 'source', executor: 'effect' },
          {
            id: 'report',
            executor: 'agent',
            config: {
              prompt: '处理结果',
              bindings: [{ name: 'root', source: 'upstream', nodeId: 'source', path: [] }],
            },
          },
        ],
        edges: [{ from: 'source', to: 'report' }],
      })
      expect((await engine.execute(id)).status).toBe('uncertain')
      expect((await submit(id, null)).status).toBe(200)
      const done = await engine.resume(id)
      expect(done.nodes.source?.output).toBeNull()
      expect(done.nodes.report?.status).toBe('succeeded')
      const skipped = engine.createRun({
        id: 'skip-flow',
        nodes: [
          { id: 'source', executor: 'effect' },
          { id: 'other', kind: 'approval' },
          {
            id: 'report',
            executor: 'agent',
            join: 'all_success',
            config: {
              prompt: '处理结果',
              bindings: [{ name: 'body', source: 'upstream', nodeId: 'source', path: ['text'] }],
            },
          },
        ],
        edges: [
          { from: 'source', to: 'report' },
          { from: 'other', to: 'report' },
        ],
      })
      expect((await engine.execute(skipped)).status).toBe('uncertain')
      engine.approve(skipped, 'other', { approved: false })
      expect((await submit(skipped, null)).status).toBe(200)
      expect((await engine.resume(skipped)).nodes.report?.status).toBe('skipped')
    } finally {
      store.close()
    }
  })
  it('生成长度限制、协议、服务、未配置分别返回可操作 code，不泄露请求或原始输出', async () => {
    const length = await generate(new MockLanguageModelV4({ doGenerate: answer(secret, 'length') }))
    expect(length.body).toMatchObject({
      code: 'invalid_output',
      detail: { finishReason: 'length', maxOutputTokens: 32768, usage: { totalTokens: 12 } },
    })
    expect(length.body.error).toContain('长度限制')
    const invalid = await generate(new MockLanguageModelV4({ doGenerate: answer(secret) }))
    expect(invalid.body).toMatchObject({ code: 'invalid_output' })
    const fault = await generate(new MockLanguageModelV4({ doGenerate: async () => broken() }))
    expect(fault.body).toMatchObject({ code: 'model_error' })
    expect((await generate(null)).body).toMatchObject({ code: 'model_configuration' })
  })
  it.each(['agent', 'verify'] as const)(
    '%s 截断、服务异常与超时保留失败语义及未知副作用边界',
    async (executor) => {
      for (const [model, code] of [
        [new MockLanguageModelV4({ doGenerate: answer(secret, 'length') }), 'invalid_output'],
        [new MockLanguageModelV4({ doGenerate: async () => broken() }), 'model_error'],
      ] as const) {
        const engine = new WorkflowEngine(createRegistry(model))
        const run = await engine.execute(engine.createRun(flow(executor)))
        expect(run.nodes.model?.failure?.code).toBe(code)
        expect(run.nodes.end?.status).toBe('skipped')
        expect(JSON.stringify(run)).not.toContain(secret)
        expect(model.doGenerateCalls).toHaveLength(1)
      }
      const slow = new MockLanguageModelV4({
        doGenerate: async (options) => {
          await delay(1000, undefined, { signal: options.abortSignal })
          return answer('正文')
        },
      })
      const engine = new WorkflowEngine(createRegistry(slow))
      const run = await engine.execute(engine.createRun(flow(executor, 25)))
      expect(run.nodes.model?.status).toBe('uncertain')
      expect(run.nodes.model?.failure?.code).toBe('timeout')
      expect(run.nodes.end?.status).not.toBe('succeeded')
    },
  )
  it.each(['agent', 'verify'] as const)(
    '%s 模型显式报告 error 不误分类为结构化协议故障',
    async (executor) => {
      const engine = new WorkflowEngine(
        createRegistry(new MockLanguageModelV4({ doGenerate: answer(secret, 'error') })),
      )
      const def = flow(executor)
      if (executor === 'agent')
        def.nodes[1]!.config = { outputFields: [{ name: 'summary', description: '总结' }] }
      const run = await engine.execute(engine.createRun(def))
      expect(run.nodes.model?.failure).toMatchObject({
        code: 'model_error',
        detail: { finishReason: 'error', usage: { totalTokens: 12 } },
      })
      expect(run.nodes.end?.status).toBe('skipped')
      expect(JSON.stringify(run)).not.toContain(secret)
    },
  )
  it('Judge 正常结束但输出无效时不保存模型原文', async () => {
    const model = new MockLanguageModelV4({ doGenerate: answer(secret) })
    const engine = new WorkflowEngine(createRegistry(model))
    const run = await engine.execute(engine.createRun(flow('verify')))
    expect(run.nodes.model?.failure).toMatchObject({
      code: 'invalid_output',
      detail: { outputLength: secret.length },
    })
    expect(JSON.stringify(run)).not.toContain(secret)
  })
  it.each([
    ['agent', 401, false, '认证失败'],
    ['verify', 401, false, '认证失败'],
    ['agent', 403, false, '拒绝访问'],
    ['verify', 403, false, '拒绝访问'],
    ['agent', 429, true, '限流或额度'],
    ['verify', 429, true, '限流或额度'],
    ['agent', 503, true, '暂时不可用'],
    ['verify', 503, true, '暂时不可用'],
  ] as const)(
    '%s 供应商 HTTP %i 故障仅记录安全状态、明确指引且不自动重试',
    async (executor, statusCode, retryable, guidance) => {
      const model = new MockLanguageModelV4({
        doGenerate: async () => {
          throw new APICallError({
            message: secret,
            url: 'https://example.test/messages',
            requestBodyValues: { secret },
            statusCode,
            responseHeaders: { authorization: secret },
            responseBody: secret,
          })
        },
      })
      const engine = new WorkflowEngine(createRegistry(model))
      const run = await engine.execute(engine.createRun(flow(executor)))
      expect(run.nodes.model?.failure).toMatchObject({
        code: 'model_error',
        detail: { statusCode, retryable },
      })
      expect(run.nodes.model?.error).toContain(guidance)
      expect(run.nodes.model?.error).toContain('HTTP ' + statusCode)
      expect(model.doGenerateCalls).toHaveLength(1)
      expect(JSON.stringify(run)).not.toContain(secret)
      expect(JSON.stringify(run)).not.toContain('example.test/messages')
    },
  )
  it('取消模型调用不冒充模型故障，且不激活下游', async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        await delay(1000, undefined, { signal: options.abortSignal })
        return answer('正文')
      },
    })
    const engine = new WorkflowEngine(createRegistry(model))
    const id = engine.createRun(flow('agent'))
    const pending = engine.execute(id)
    for (let i = 0; i < 100 && !model.doGenerateCalls.length; i++) await delay(5)
    engine.cancel(id)
    const run = await pending
    expect(run.nodes.model?.status).toBe('uncertain')
    expect(run.nodes.model?.failure?.code).toBe('cancelled')
    expect(run.nodes.end?.status).not.toBe('succeeded')
  })
  it('实际工具错误拒绝下游，即使模型随后返回文本', async () => {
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
        answer('虚构的文章结果'),
      ],
    })
    const engine = new WorkflowEngine(createRegistry(model, async () => broken()))
    const def = flow('agent')
    def.nodes[1]!.config = { prompt: '阅读网页', allowReadWebpage: true }
    const run = await engine.execute(engine.createRun(def, 'https://example.com'))
    expect(run.nodes.model?.failure?.code).toBe('tool_error')
    expect(run.nodes.end?.status).toBe('skipped')
    expect(JSON.stringify(run)).not.toContain(secret)
  })
})

it('模型解析器故障和未配置运行入口返回安全模型配置错误，不保存凭据', async () => {
  for (const executor of ['agent', 'verify'] as const) {
    const def = flow(executor)
    def.nodes[1]!.config = { ...(def.nodes[1]!.config as object), model: 'allowed-model' }
    const engine = new WorkflowEngine(createRegistry(null, undefined, () => broken()))
    const run = await engine.execute(engine.createRun(def))
    expect(run.nodes.model?.failure?.code).toBe('model_configuration')
    expect(run.nodes.end?.status).toBe('skipped')
    expect(JSON.stringify(run)).not.toContain(secret)
  }
  const store = new StudioStore(':memory:')
  const app = createApp({
    store,
    engine: new WorkflowEngine(createRegistry(null), { store }),
    model: null,
  })
  try {
    const response = await app.request('http://localhost/api/runs/template/knowledge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: 'https://example.com' }),
    })
    expect(await response.json()).toMatchObject({ code: 'model_configuration' })
    expect(store.list()).toHaveLength(0)
    const malformed = await app.request('http://localhost/api/workflows', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: secret,
    })
    const body = await malformed.json()
    expect(body).toMatchObject({ code: 'input_error' })
    expect(JSON.stringify(body)).not.toContain(secret)
  } finally {
    store.close()
  }
})

it('Agent 网址预检查和实际工具失败保留 Fake-IP、超时原因，手动原文不发网络请求', async () => {
  const def = flow('agent')
  def.nodes[1]!.config = { prompt: '阅读网页', allowReadWebpage: true }
  let reads = 0
  const model = new MockLanguageModelV4({
    doGenerate: [
      {
        content: [{ type: 'tool-call', toolCallId: 'read', toolName: 'read_webpage', input: '{}' }],
        finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
        usage,
        warnings: [],
      },
      answer('未经验证的内容'),
    ],
  })
  const engine = new WorkflowEngine(
    createRegistry(model, async () => {
      reads++
      throw new WebpageError('网页读取超时，请检查网络或粘贴正文', 'timeout')
    }),
  )
  const blocked = await engine.execute(engine.createRun(def, 'http://198.18.0.1/article'))
  expect(blocked.nodes.model?.error).toContain('Fake-IP')
  expect(blocked.nodes.model?.failure).toMatchObject({
    code: 'tool_error',
    detail: { reason: 'fake_ip' },
  })
  expect(model.doGenerateCalls).toHaveLength(0)
  expect(reads).toBe(0)
  const timed = await engine.execute(engine.createRun(def, 'https://example.com/article'))
  expect(timed.nodes.model?.error).toContain('超时')
  expect(timed.nodes.model?.failure).toMatchObject({
    code: 'tool_error',
    detail: { reason: 'timeout' },
  })
  expect(timed.nodes.end?.status).toBe('skipped')
  expect(reads).toBe(1)
  const manual = await engine.execute(
    engine.createRun(def, { source: 'manual', text: '用户提供的原文', url: 'http://127.0.0.1' }),
  )
  expect(manual.nodes.model?.failure?.code).toBe('input_error')
  expect(reads).toBe(1)
})
