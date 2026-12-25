import { afterEach, describe, expect, it } from 'vitest'
import { StudioStore } from '../../server/storage.ts'
import { createApp } from '../../server/app.ts'
import { emptyDocument } from '../../studio/document.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { createRegistry } from '../../server/executors.ts'
import { z } from 'zod'
import { documentSchema } from '../../studio/document.ts'
const setup = () => {
  const store = new StudioStore(':memory:')
  const engine = new WorkflowEngine(createRegistry(), { store })
  const app = createApp({ store, engine })
  const request = (path: string, method = 'GET', body?: unknown) =>
    app.request('http://127.0.0.1:3210' + path, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
  return { store, engine, request }
}
const stores: StudioStore[] = []
afterEach(() => {
  for (const store of stores.splice(0)) store.close()
})
describe('模板管理及冻结快照', () => {
  it('创建、读取、版本冲突、删除', async () => {
    const { store, request } = setup()
    stores.push(store)
    const doc = emptyDocument('sample', '示例')
    const created = await request('/api/workflows', 'POST', doc)
    expect(created.status).toBe(201)
    const saved = documentSchema.parse(await created.json())
    expect(saved.version).toBe(1)
    const list = await request('/api/workflows')
    expect(z.array(documentSchema).parse(await list.json())).toHaveLength(1)
    const edit = { ...saved, name: '修改' }
    expect((await request('/api/workflows/sample', 'PUT', edit)).status).toBe(200)
    expect((await request('/api/workflows/sample', 'PUT', edit)).status).toBe(409)
    expect((await request('/api/workflows/sample', 'DELETE', { version: 1 })).status).toBe(409)
    expect((await request('/api/workflows/sample', 'DELETE', { version: 2 })).status).toBe(200)
    expect((await request('/api/workflows/sample')).status).toBe(404)
  })
  it('拒绝非法输入、重复或环，不静默覆盖', async () => {
    const { store, request } = setup()
    stores.push(store)
    const doc = emptyDocument('sample')
    expect((await request('/api/workflows', 'POST', doc)).status).toBe(201)
    expect((await request('/api/workflows', 'POST', doc)).status).toBe(409)
    const invalid = emptyDocument('bad')
    invalid.definition.edges.push({ from: 'end', to: 'start' })
    expect((await request('/api/workflows', 'POST', invalid)).status).toBe(400)
    expect((await request('/api/workflows', 'POST', { ...doc, arbitrary: 'x' })).status).toBe(400)
  })
  it('运行元数据与定义同事务持久化，后续修改不影响历史', () => {
    const { store, engine } = setup()
    stores.push(store)
    const doc = store.createDocument(emptyDocument('sample'))
    const id = engine.createRun(doc.definition, null, z.json().parse(doc))
    store.updateDocument({
      ...doc,
      name: '后来',
      layout: { ...doc.layout, nodes: { ...doc.layout.nodes, start: { x: 199, y: 299 } } },
    })
    const frozen = documentSchema.parse(engine.getRun(id).metadata)
    expect(frozen.name).toBe(doc.name)
    expect(frozen.layout.nodes.start).toEqual(doc.layout.nodes.start)
    expect(() =>
      store.update(id, (r) => {
        r.metadata = {}
      }),
    ).toThrow('快照')
  })
})
