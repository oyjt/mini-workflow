import { expect, it, vi } from 'vitest'
import { createApp } from '../../server/app.ts'
import { createRegistry } from '../../server/executors.ts'
import { StudioStore } from '../../server/storage.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { defaultNode, emptyDocument, validateDocument } from '../../studio/document.ts'
import { runUsage } from '../../web/src/lib/run-metrics.ts'

it('105 条长产物历史以稳定参数化分页返回摘要；完整详情独立读取', async () => {
  const store = new StudioStore(':memory:')
  const engine = new WorkflowEngine(createRegistry(null), { store })
  const app = createApp({ store, engine, model: null })
  const long = 'P1_LONG_ARTIFACT_'.repeat(3000)
  const doc = emptyDocument('p1_long', '长产物工作流')
  doc.definition.nodes.splice(1, 0, {
    ...defaultNode('task', 'artifact'),
    config: { value: long, delayMs: 0 },
  })
  doc.meta.artifact = { title: '实际长产物', type: 'task' }
  doc.layout.nodes.artifact = { x: 200, y: 100 }
  doc.definition.edges = [
    { from: 'start', to: 'artifact' },
    { from: 'artifact', to: 'end' },
  ]
  const validated = validateDocument(doc)
  try {
    store.createDocument(validated)
    for (let i = 0; i < 105; i++) {
      const id = engine.createRun(
        validated.definition,
        { task: '任务 ' + i + (i === 7 ? ' %_' : '') },
        validated,
      )
      expect((await engine.execute(id)).status).toBe('succeeded')
    }
    const expected = store
      .list()
      .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
    expect(expected).toHaveLength(105)
    expect((await app.request('http://localhost/api/runs')).status).toBe(404)
    const read = vi.spyOn(store, 'read'),
      list = vi.spyOn(store, 'list')
    const response = await app.request('http://localhost/api/runs/summary?page=1&pageSize=5')
    expect(response.status).toBe(200)
    const text = await response.text()
    const data = JSON.parse(text)
    expect(data.total).toBe(105)
    expect(data.items).toHaveLength(5)
    expect(data.workflowOptions).toContain('长产物工作流')
    expect(text).not.toContain('P1_LONG_ARTIFACT')
    expect(text).not.toMatch(/"definition"|"input"|"nodes"|"attemptHistory"/)
    expect(read).toHaveBeenCalledTimes(5)
    expect(list).not.toHaveBeenCalled()
    expect(data.items.map((item: { id: string }) => item.id)).toEqual(
      expected.slice(0, 5).map((run) => run.id),
    )
    expect(data.items[0].usage).toEqual(runUsage(expected[0]!))
    const second = await (
      await app.request('http://localhost/api/runs/summary?page=2&pageSize=5')
    ).json()
    expect(second.items.map((item: { id: string }) => item.id)).toEqual(
      expected.slice(5, 10).map((run) => run.id),
    )
    const filtered = await (
      await app.request(
        'http://localhost/api/runs/summary?q=%25_&workflowId=p1_long&status=succeeded',
      )
    ).json()
    expect(filtered.total).toBe(1)
    expect(filtered.items[0].title).toBe('任务 7 %_')
    expect((await app.request('http://localhost/api/runs/summary?pageSize=51')).status).toBe(400)
    const latest = await (await app.request('http://localhost/api/runs/latest')).json()
    expect(latest).toHaveLength(1)
    expect(latest[0].id).toBe(expected[0]!.id)
    const detail = await (await app.request('http://localhost/api/runs/' + data.items[0].id)).json()
    expect(detail.nodes.artifact.output).toBe(long)
  } finally {
    store.close()
  }
}, 20000)
