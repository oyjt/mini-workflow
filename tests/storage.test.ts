import { it, expect } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ExecutorRegistry, WorkflowEngine, SQLiteStore } from '../src/index.ts'

it('SQLite 持久化定义、节点、唯一 attempt/事件；关闭重开后同一批准幂等', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mw-storage-')),
    path = join(dir, 'runs.sqlite')
  let store = new SQLiteStore(path)
  try {
    const registry = new ExecutorRegistry().register('mock', (ctx) => ctx.input)
    let engine = new WorkflowEngine(registry, { store })
    const definition = {
      id: 'test',
      nodes: [
        { id: 'first', executor: 'mock' },
        { id: 'review', kind: 'approval' as const },
        { id: 'last', executor: 'mock' },
      ],
      edges: [
        { from: 'first', to: 'review' },
        { from: 'review', to: 'last' },
      ],
    }
    const id = engine.createRun(definition, { text: '原始' })
    definition.nodes[0]!.executor = 'changed'
    expect((await engine.execute(id)).status).toBe('waiting_approval')
    const first = engine.getRun(id).nodes.first!
    expect(first.attemptHistory).toHaveLength(1)
    expect(first.attemptHistory?.[0]?.status).toBe('succeeded')
    expect(() => new SQLiteStore(path)).toThrow('调度器')
    store.close()
    store = new SQLiteStore(path)
    engine = new WorkflowEngine(registry, { store })
    expect(engine.getRun(id).definition.nodes[0]?.executor).toBe('mock')
    const decision = { approved: true, output: { note: '同意' } }
    engine.approve(id, 'review', decision)
    const count = store.events(id).length
    engine.approve(id, 'review', decision)
    expect(store.events(id).length).toBe(count)
    expect(() => engine.approve(id, 'review', { approved: false })).toThrow()
    const done = await engine.resume(id)
    expect(done.status).toBe('succeeded')
    expect(done.nodes.first?.attempts).toBe(1)
    expect(done.nodes.last?.attempts).toBe(1)
    const db = new DatabaseSync(path, { readOnly: true })
    try {
      expect(db.prepare('SELECT count(*) AS n FROM node_attempts WHERE run_id=?').get(id)?.n).toBe(
        2,
      )
      expect(
        db
          .prepare('SELECT count(*) AS n FROM workflow_events WHERE run_id=? AND type=?')
          .get(id, 'approval_decided')?.n,
      ).toBe(1)
      expect(db.prepare('SELECT count(*) AS n FROM node_runs WHERE run_id=?').get(id)?.n).toBe(3)
    } finally {
      db.close()
    }
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('SQLite 原子事务回滚，失败变更不写入节点或事件', () => {
  const store = new SQLiteStore(':memory:')
  try {
    const engine = new WorkflowEngine(
      new ExecutorRegistry().register('mock', () => null),
      { store },
    )
    const id = engine.createRun({ id: 'atomic', nodes: [{ id: 'a', executor: 'mock' }], edges: [] })
    const snapshot = store.read(id),
      events = store.events(id)
    expect(() =>
      store.update(id, (r) => {
        r.nodes.a!.status = 'ready'
        throw Error('rollback')
      }),
    ).toThrow('rollback')
    expect(() =>
      store.update(id, (r) => {
        r.nodes.a!.status = 'succeeded'
      }),
    ).toThrow('非法')
    expect(() =>
      store.update(id, (r) => {
        r.definition.nodes[0]!.executor = 'changed'
      }),
    ).toThrow('快照')
    expect(store.read(id)).toEqual(snapshot)
    expect(store.events(id)).toEqual(events)
  } finally {
    store.close()
  }
})
