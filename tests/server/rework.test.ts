import { it, expect, vi } from 'vitest'
import { WorkflowEngine } from '../../src/engine.ts'
import { StudioStore } from '../../server/storage.ts'
import { createApp } from '../../server/app.ts'
import { StudioService } from '../../server/service.ts'
import { createRegistry } from '../../server/executors.ts'
import { defaultNode, emptyDocument } from '../../studio/document.ts'
import { MockLanguageModelV4 } from 'ai/test'
import { setTimeout as delay } from 'node:timers/promises'
import { runUsage } from '../../web/src/lib/run-metrics.ts'
const fixture = (texts: string[]) =>
  new MockLanguageModelV4({
    doGenerate: texts.map((text) => ({
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 2, noCache: 2, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 3, text: 3, reasoning: undefined },
      },
      warnings: [],
    })),
  })
function definition(auto = true) {
  const doc = emptyDocument('rework')
  doc.definition.nodes.splice(
    1,
    0,
    defaultNode('agent', 'agent'),
    {
      ...defaultNode('verify', 'verify'),
      config: {
        mode: 'assert',
        source: 'agent',
        assertions: [{ label: '必须完成', op: 'eq', path: ['text'], value: '完成' }],
        ...(auto ? { rework: { target: 'agent', maxRounds: 1 } } : {}),
      },
    },
    defaultNode('approval', 'approval'),
  )
  for (const [i, id] of ['agent', 'verify', 'approval'].entries()) {
    doc.meta[id] = { title: id, type: id as 'agent' | 'verify' | 'approval' }
    doc.layout.nodes[id] = { x: i * 300 + 250, y: 100 }
  }
  doc.definition.edges = [
    { from: 'start', to: 'agent' },
    { from: 'agent', to: 'verify' },
    { from: 'verify', to: 'approval' },
    { from: 'approval', to: 'end' },
  ]
  return doc
}
async function wait(fn: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (fn()) return
    await delay(20)
  }
  throw Error('运行超时')
}
it('验收失败触发有界新运行，历史不可修改、复用上游、人工审批重新等待', async () => {
  const store = new StudioStore(':memory:'),
    model = fixture(['不足', '完成']),
    engine = new WorkflowEngine(createRegistry(model), { store }),
    service = new StudioService(store, engine, true)
  try {
    const doc = store.createDocument(definition())
    const first = service.start(doc.definition.id, doc.version, '任务')
    await wait(() =>
      store.list().some((r) => r.rework?.parentId === first.id && r.status === 'waiting_approval'),
    )
    const parent = store.read(first.id),
      child = store.list().find((r) => r.rework?.parentId === first.id)!
    expect(parent.status).toBe('failed')
    expect(parent.nodes.verify?.failure?.code).toBe('acceptance_failed')
    expect(child.rework?.round).toBe(1)
    expect(child.rework?.automatic).toBe(true)
    expect(child.nodes.start?.attempts).toBe(0)
    expect(child.nodes.approval?.status).toBe('waiting_approval')
    const app = createApp({ store, engine, model })
    const lineage = await (
      await app.request('http://localhost/api/runs/' + parent.id + '/lineage')
    ).json()
    expect(lineage.map((x: { id: string }) => x.id)).toEqual([parent.id, child.id])
    const blocked = await (
      await app.request('http://localhost/api/runs/delete/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: [parent.id] }),
      })
    ).json()
    expect(blocked.records.map((x: { id: string }) => x.id)).toEqual([parent.id, child.id])
    expect(blocked.allowed).toBe(false)
    const listSpy = vi.spyOn(store, 'list')
    const preview = await app.request(
      'http://localhost/api/runs/' + parent.id + '/rework/preview/agent',
    )
    expect((await preview.json()).allowed).toBe(false)
    expect(listSpy).not.toHaveBeenCalled()
    listSpy.mockRestore()
    expect(store.list()).toHaveLength(2)
    const summaries = await (await app.request('http://localhost/api/runs/summary')).json()
    expect(summaries.items.find((item: { id: string }) => item.id === child.id).usage).toEqual(
      runUsage(child),
    )
    expect(summaries.items.find((item: { id: string }) => item.id === parent.id).usage).toEqual(
      runUsage(parent),
    )
    expect(model.doGenerateCalls).toHaveLength(2)
    expect(JSON.stringify(model.doGenerateCalls[1])).toContain('revision')
    engine.approve(child.id, 'approval', { approved: true })
    service.launch(child.id, true)
    await wait(() => store.read(child.id).status === 'succeeded')
    expect(() => service.rework(first.id, 'agent', '不同反馈')).toThrow(/已有返工/)
    expect(() => service.rework(child.id, 'agent', '反馈', false, 1)).toThrow(/上限/)
    await delay(20)
    expect(() => service.deleteRuns([parent.id])).toThrow(/返工记录/)
    expect(() => service.deleteRuns([child.id])).toThrow(/返工记录/)
    expect(service.deleteRuns([parent.id, child.id])).toBe(2)
    expect(store.list()).toHaveLength(0)
  } finally {
    store.close()
  }
})
it('持续验收失败达到谱系上限，人工反馈不能重置预算或返工次数', async () => {
  const store = new StudioStore(':memory:'),
    model = fixture(['不足', '不够', '完成']),
    engine = new WorkflowEngine(createRegistry(model), { store }),
    service = new StudioService(store, engine, true)
  try {
    const doc = store.createDocument(definition())
    const first = service.start(doc.definition.id, doc.version, null)
    await wait(() =>
      store.list().some((r) => r.rework?.parentId === first.id && r.status === 'failed'),
    )
    const child = store.list().find((r) => r.rework?.parentId === first.id)!
    expect(store.list()).toHaveLength(2)
    expect(() => service.rework(child.id, 'agent', '明确改为完成', false, 3)).toThrow(/上限/)
    expect(model.doGenerateCalls).toHaveLength(2)
    expect(store.list()).toHaveLength(2)
  } finally {
    store.close()
  }
})

it('SQLite 重启恢复已创建 pending 子运行，不重复生成返工记录', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createRework } = await import('../../server/rework.ts')
  const dir = mkdtempSync(join(tmpdir(), 'mw-rework-restart-')),
    path = join(dir, 'db.sqlite')
  let store = new StudioStore(path)
  try {
    const doc = store.createDocument(definition())
    let engine = new WorkflowEngine(createRegistry(fixture(['不足'])), { store })
    const parentId = engine.createRun(doc.definition, null)
    const parent = await engine.execute(parentId)
    const child = createRework(store, parent, 'agent', '确定反馈', true, 1)
    expect(child.status).toBe('pending')
    store.close()
    store = new StudioStore(path)
    const model = fixture(['完成'])
    engine = new WorkflowEngine(createRegistry(model), { store })
    const service = new StudioService(store, engine, true)
    service.recover()
    await wait(() => store.read(child.id).status === 'waiting_approval')
    expect(store.list()).toHaveLength(2)
    expect(model.doGenerateCalls).toHaveLength(1)
    engine.cancel(child.id)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('协议异常后可只手动重新执行 Judge，不重复 Agent 调用且重新审批', async () => {
  const store = new StudioStore(':memory:'),
    model = fixture([
      '完成',
      '非法 JSON',
      JSON.stringify({
        checks: [{ criterionId: 0, passed: true, reason: '已完成', evidence: '完成' }],
      }),
    ])
  const engine = new WorkflowEngine(createRegistry(model), { store }),
    service = new StudioService(store, engine, true)
  try {
    const source = definition(false)
    source.definition.nodes.find((n) => n.id === 'verify')!.config = {
      mode: 'judge',
      source: 'agent',
      criteria: ['完成'],
    }
    const doc = store.createDocument(source),
      first = service.start(doc.definition.id, doc.version, null)
    await wait(() => store.read(first.id).status === 'failed')
    expect(store.read(first.id).nodes.verify?.failure?.code).toBe('invalid_output')
    const child = service.rework(first.id, 'verify', '重试协议故障')
    await wait(() => store.read(child.id).status === 'waiting_approval')
    expect(store.read(child.id).nodes.agent?.attempts).toBe(0)
    expect(store.read(child.id).nodes.verify?.attempts).toBe(1)
    expect(runUsage(store.read(child.id))).toMatchObject({
      totalTokens: 5,
      attempts: 1,
      partial: false,
    })
    expect(runUsage(store.read(first.id)).attempts).toBe(2)
    expect(model.doGenerateCalls).toHaveLength(3)
    expect(store.read(first.id).status).toBe('failed')
    engine.cancel(child.id)
  } finally {
    store.close()
  }
})
it('没有模型也可手动重执行确定性任务，拒绝 Start/End/Approval 目标', async () => {
  const store = new StudioStore(':memory:'),
    engine = new WorkflowEngine(createRegistry(null), { store }),
    service = new StudioService(store, engine, false)
  try {
    const doc = emptyDocument('plainRework')
    doc.definition.nodes.push(defaultNode('script', 'data'))
    doc.meta.data = { type: 'script', title: '数据' }
    doc.layout.nodes.data = { x: 200, y: 0 }
    doc.definition.edges = [
      { from: 'start', to: 'data' },
      { from: 'data', to: 'end' },
    ]
    const saved = store.createDocument(doc),
      first = service.start(saved.definition.id, saved.version, '值')
    await wait(() => store.read(first.id).status === 'succeeded')
    for (const id of ['start', 'end'])
      expect(() => service.rework(first.id, id, '不允许')).toThrow(/仅支持/)
    const child = service.rework(first.id, 'data', '重新计算')
    await wait(() => store.read(child.id).status === 'succeeded')
    expect(store.read(child.id).nodes.start?.attempts).toBe(0)
    expect(store.read(child.id).nodes.data?.attempts).toBe(1)
  } finally {
    store.close()
  }
})

it('手工返工继承已观察的模型/单次预算，重启后不因环境改大；已完成审批不重放', async () => {
  const store = new StudioStore(':memory:'),
    model = fixture(['不足', '完成']),
    engine = new WorkflowEngine(createRegistry(model), { store }),
    service = new StudioService(store, engine, true)
  try {
    vi.stubEnv('AI_MAX_OUTPUT_TOKENS', '2000')
    const doc = store.createDocument(definition(false))
    const run = service.start(doc.definition.id, doc.version, '任务')
    await wait(() => store.read(run.id).status === 'failed')
    vi.stubEnv('AI_MAX_OUTPUT_TOKENS', '6000')
    const child = service.rework(run.id, 'agent', '请改为完成')
    await wait(() => store.read(child.id).status === 'waiting_approval')
    expect(model.doGenerateCalls.map((c) => c.maxOutputTokens)).toEqual([2000, 2000])
    expect(
      store.read(child.id).definition.nodes.find((n) => n.id === 'agent')?.config,
    ).toMatchObject({ maxOutputTokens: 2000, model: model.modelId })
    engine.approve(child.id, 'approval', { approved: true })
    service.launch(child.id, true)
    await wait(() => store.read(child.id).status === 'succeeded')
    expect(() => service.rework(child.id, 'agent', '不要重复审批')).toThrow(/审批/)
    expect(service.rework(run.id, 'agent', '请改为完成').id).toBe(child.id)
  } finally {
    vi.unstubAllEnvs()
    store.close()
  }
})
