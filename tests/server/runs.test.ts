import { describe, it, expect } from 'vitest'
import { setTimeout as delay } from 'node:timers/promises'
import { StudioStore } from '../../server/storage.ts'
import { createApp } from '../../server/app.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { createRegistry } from '../../server/executors.ts'
import { defaultNode, emptyDocument, documentSchema } from '../../studio/document.ts'
import type { WorkflowRun, WorkflowEvent } from '../../src/types.ts'
const setup = () => {
  const store = new StudioStore(':memory:')
  const engine = new WorkflowEngine(createRegistry(), { store })
  const app = createApp({ store, engine })
  const req = (
    path: string,
    method = 'GET',
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request('http://localhost' + path, {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  return { store, engine, req }
}
async function waitFor(engine: WorkflowEngine, id: string, status: WorkflowRun['status']) {
  for (let i = 0; i < 100; i++) {
    const r = engine.getRun(id)
    if (r.status === status) return r
    await delay(10)
  }
  throw Error('未进入状态 ' + status)
}
function approvalDoc() {
  const doc = emptyDocument('approval', '审批测试')
  doc.definition.nodes.splice(1, 0, defaultNode('approval', 'approve'))
  doc.layout.nodes.approve = { x: 200, y: 100 }
  doc.meta.approve = { type: 'approval', title: '审批' }
  doc.definition.edges = [
    { from: 'start', to: 'approve' },
    { from: 'approve', to: 'end' },
  ]
  return doc
}
async function sseUntilSnapshot(res: Response) {
  expect(res.headers.get('content-type')).toContain('text/event-stream')
  const reader = res.body!.getReader(),
    decoder = new TextDecoder()
  let text = ''
  try {
    while (!text.includes('event: snapshot') || !text.endsWith('\n\n')) {
      const result = await reader.read()
      if (result.done) break
      text += decoder.decode(result.value, { stream: true })
    }
  } finally {
    await reader.cancel()
  }
  const events: WorkflowEvent[] = []
  for (const block of text.split('\n\n')) {
    if (block.includes('event: workflow')) {
      const line = block.split('\n').find((line) => line.startsWith('data: '))
      if (line) events.push(JSON.parse(line.slice(6)) as WorkflowEvent)
    }
  }
  return { events, text }
}
describe('运行与 SSE', () => {
  it('真实 Core 执行、历史补齐、审批后续传及重复审批幂等', async () => {
    const { store, engine, req } = setup()
    try {
      const saved = documentSchema.parse(
        await (await req('/api/workflows', 'POST', approvalDoc())).json(),
      )
      const started = await req('/api/workflows/approval/runs', 'POST', {
        version: saved.version,
        input: { hello: true },
      })
      expect(started.status).toBe(201)
      const id = ((await started.json()) as WorkflowRun).id
      await waitFor(engine, id, 'waiting_approval')
      const first = await sseUntilSnapshot(await req('/api/runs/' + id + '/events'))
      expect(first.events.some((e) => e.type === 'node_status')).toBe(true)
      const after = first.events.at(-1)!.id
      expect(
        (await req('/api/runs/' + id + '/nodes/approve/approve', 'POST', { approved: true }))
          .status,
      ).toBe(200)
      await waitFor(engine, id, 'succeeded')
      expect(
        (await req('/api/runs/' + id + '/nodes/approve/approve', 'POST', { approved: true }))
          .status,
      ).toBe(200)
      const next = await sseUntilSnapshot(
        await req('/api/runs/' + id + '/events', 'GET', undefined, {
          'last-event-id': String(after),
        }),
      )
      expect(next.events.length).toBeGreaterThan(0)
      expect(next.events.every((e) => e.id > after)).toBe(true)
      expect(next.events.filter((e) => e.type === 'approval_decided')).toHaveLength(1)
      expect(next.events.some((e) => e.type === 'route_selected')).toBe(true)
      expect(next.events.some((e) => e.type === 'node_log')).toBe(true)
      expect(engine.getRun(id).nodes.start?.attempts).toBe(1)
    } finally {
      store.close()
    }
  })
  it('SSE 已连接后实际执行状态提交可唤醒订阅', async () => {
    const { store, engine, req } = setup()
    try {
      const saved = store.createDocument(approvalDoc())
      const run = (await (
        await req('/api/workflows/approval/runs', 'POST', { version: saved.version })
      ).json()) as WorkflowRun
      await waitFor(engine, run.id, 'waiting_approval')
      const after = store.events(run.id).at(-1)!.id
      const response = await req('/api/runs/' + run.id + '/events', 'GET', undefined, {
        'last-event-id': String(after),
      })
      const reader = response.body!.getReader()
      const text = new TextDecoder()
      try {
        expect(text.decode((await reader.read()).value)).toContain('snapshot')
        const approval = await req('/api/runs/' + run.id + '/nodes/approve/approve', 'POST', {
          approved: true,
        })
        expect(approval.status).toBe(200)
        let buffer = ''
        for (let i = 0; i < 50 && !buffer.includes('approval_decided'); i++)
          buffer += text.decode((await reader.read()).value)
        expect(buffer).toContain('approval_decided')
      } finally {
        await reader.cancel()
      }
      await waitFor(engine, run.id, 'succeeded')
    } finally {
      store.close()
    }
  })
  it('并行汇合时未选中的条件边不传递上游输出', async () => {
    const { store, engine } = setup()
    try {
      const id = engine.createRun({
        id: 'routing',
        nodes: [
          { ...defaultNode('task', 'a'), config: { value: { ok: false }, delayMs: 0 } },
          { ...defaultNode('task', 'b'), config: { value: 42, delayMs: 0 } },
          { ...defaultNode('end', 'end'), join: 'none_failed_min_one_success' },
        ],
        edges: [
          { from: 'a', to: 'end', when: { op: 'eq', path: ['ok'], value: true } },
          { from: 'b', to: 'end' },
        ],
      })
      const result = await engine.execute(id)
      expect(result.nodes.end?.output).toEqual({ b: 42 })
      expect(result.nodes.end?.input?.upstream).toEqual({ b: 42 })
      expect(result.nodes.end?.attemptHistory?.[0]?.input?.upstream).toEqual({ b: 42 })
      expect(
        store
          .events(id)
          .filter((e) => e.type === 'route_selected')
          .map((e) => e.detail),
      ).toContainEqual({ from: 'a', to: 'end', state: 'skip' })
    } finally {
      store.close()
    }
  })
})

it('批量删除事务回滚、活动运行拒绝及终态事件级联清理', async () => {
  const { store, engine, req } = setup()
  try {
    await req('/api/workflows', 'POST', approvalDoc())
    const started = await req('/api/workflows/approval/runs', 'POST', { version: 1, input: 'x' })
    const active = ((await started.json()) as WorkflowRun).id
    await waitFor(engine, active, 'waiting_approval')
    const complete = engine.createRun(emptyDocument('done').definition, null)
    await engine.execute(complete)
    expect(store.events(complete).length).toBeGreaterThan(0)
    expect((await req('/api/runs/delete', 'POST', { ids: [complete, active] })).status).toBe(409)
    expect(store.read(complete).status).toBe('succeeded')
    expect((await req('/api/runs/delete', 'POST', { ids: [complete] })).status).toBe(200)
    expect((await req('/api/runs/' + complete)).status).toBe(404)
    expect((await req('/api/runs/' + complete + '/events')).status).toBe(404)
    expect(store.read(active).status).toBe('waiting_approval')
    expect(store.listDocuments()).toHaveLength(1)
  } finally {
    store.close()
  }
})

it('终态事务通知早于调度收尾时禁止删除，结束后可清理级联记录', async () => {
  class InspectStore extends StudioStore {
    count(table: 'node_runs' | 'node_attempts' | 'workflow_events', id: string) {
      return Number(
        this.db.prepare('SELECT count(*) AS count FROM ' + table + ' WHERE run_id=?').get(id)
          ?.count,
      )
    }
  }
  const store = new InspectStore(':memory:')
  const engine = new WorkflowEngine(createRegistry(), { store })
  const { StudioService } = await import('../../server/service.ts')
  const service = new StudioService(store, engine)
  try {
    const id = engine.createRun(emptyDocument('settling').definition, null)
    let blocked = false
    const unsubscribe = store.subscribe(id, () => {
      if (store.read(id).status === 'succeeded') {
        try {
          service.deleteRuns([id])
        } catch (e) {
          blocked = String(e).includes('收尾')
        }
      }
    })
    service.launch(id)
    await waitFor(engine, id, 'succeeded')
    await delay(10)
    unsubscribe()
    expect(blocked).toBe(true)
    expect(store.count('node_runs', id)).toBeGreaterThan(0)
    expect(store.count('node_attempts', id)).toBeGreaterThan(0)
    expect(store.count('workflow_events', id)).toBeGreaterThan(0)
    expect(service.deleteRuns([id])).toBe(1)
    expect(store.count('node_runs', id)).toBe(0)
    expect(store.count('node_attempts', id)).toBe(0)
    expect(store.count('workflow_events', id)).toBe(0)
  } finally {
    store.close()
  }
})
