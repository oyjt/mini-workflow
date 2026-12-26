import { it, expect } from 'vitest'
import { WorkflowEngine } from '../../src/engine.ts'
import { StudioStore } from '../../server/storage.ts'
import { StudioService } from '../../server/service.ts'
import { createRegistry } from '../../server/executors.ts'
import { defaultNode, emptyDocument } from '../../studio/document.ts'
import { MockLanguageModelV4 } from 'ai/test'
import { setTimeout as delay } from 'node:timers/promises'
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
    expect(model.doGenerateCalls).toHaveLength(2)
    expect(JSON.stringify(model.doGenerateCalls[1])).toContain('revision')
    engine.approve(child.id, 'approval', { approved: true })
    service.launch(child.id, true)
    await wait(() => store.read(child.id).status === 'succeeded')
    expect(() => service.rework(first.id, 'agent', '不同反馈')).toThrow(/已有返工/)
    expect(() => service.rework(child.id, 'agent', '反馈', false, 1)).toThrow(/上限/)
  } finally {
    store.close()
  }
})
it('持续验收失败达到自动上限，人工反馈仍需明确请求', async () => {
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
    const manual = service.rework(child.id, 'agent', '明确改为完成')
    await wait(() => store.read(manual.id).status === 'waiting_approval')
    expect(store.read(manual.id).rework?.automatic).toBe(false)
    expect(service.rework(child.id, 'agent', '明确改为完成').id).toBe(manual.id)
    engine.cancel(manual.id)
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
