import { describe, expect, it } from 'vitest'
import { WorkflowEngine, ExecutorRegistry } from '../src/index.ts'
import type { WorkflowDefinition } from '../src/index.ts'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}
const def = (ids: string[], edges: [string, string][]): WorkflowDefinition => ({
  id: 'workflow',
  nodes: ids.map((id) => ({ id, executor: 'mock' })),
  edges: edges.map(([from, to]) => ({ from, to })),
})

describe('执行引擎', () => {
  it('实际顺序执行、传递 workflow input 和直接上游输出', async () => {
    const registry = new ExecutorRegistry().register('mock', async (ctx) =>
      ctx.nodeId === 'a' ? { input: ctx.input, value: 5 } : (ctx.upstream.a ?? null),
    )
    const engine = new WorkflowEngine(registry)
    const id = engine.createRun(def(['a', 'b'], [['a', 'b']]), { hello: 'world' })
    const run = await engine.execute(id)
    expect(run.status).toBe('succeeded')
    expect(run.nodes.b?.output).toEqual({ input: { hello: 'world' }, value: 5 })
    expect(run.nodes.a?.attempts).toBe(1)
    expect(run.nodes.b?.attempts).toBe(1)
    expect(engine.getRun(id)).toEqual(run)
  })
  it('菱形 DAG 并行、汇合不重复执行', async () => {
    const b = deferred(),
      c = deferred(),
      startedB = deferred(),
      startedC = deferred()
    let join = 0
    const registry = new ExecutorRegistry().register('mock', async (ctx) => {
      if (ctx.nodeId === 'b') {
        startedB.resolve()
        await b.promise
      }
      if (ctx.nodeId === 'c') {
        startedC.resolve()
        await c.promise
      }
      if (ctx.nodeId === 'd') {
        join++
        expect(Object.keys(ctx.upstream).sort()).toEqual(['b', 'c'])
      }
      return ctx.nodeId
    })
    const engine = new WorkflowEngine(registry, { maxConcurrency: 2 })
    const id = engine.createRun(
      def(
        ['a', 'b', 'c', 'd'],
        [
          ['a', 'b'],
          ['a', 'c'],
          ['b', 'd'],
          ['c', 'd'],
        ],
      ),
    )
    const completion = engine.execute(id)
    await Promise.all([startedB.promise, startedC.promise])
    expect(join).toBe(0)
    b.resolve()
    c.resolve()
    expect((await completion).status).toBe('succeeded')
    expect(join).toBe(1)
  })
  it('慢任务不阻塞满足自身依赖的后续节点，不存在全局 Promise.all 屏障', async () => {
    const slow = deferred(),
      slowStarted = deferred(),
      fastDownstream = deferred()
    const registry = new ExecutorRegistry().register('mock', async (ctx) => {
      if (ctx.nodeId === 'slow') {
        slowStarted.resolve()
        await slow.promise
      }
      if (ctx.nodeId === 'afterFast') fastDownstream.resolve()
      return ctx.nodeId
    })
    const engine = new WorkflowEngine(registry, { maxConcurrency: 2 })
    const id = engine.createRun(def(['slow', 'fast', 'afterFast'], [['fast', 'afterFast']]))
    const done = engine.execute(id)
    try {
      await slowStarted.promise
      await Promise.race([
        fastDownstream.promise,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(Error('下游被无关慢任务阻塞')), 500),
        ),
      ])
      expect(engine.getRun(id).nodes.slow?.status).toBe('running')
    } finally {
      slow.resolve()
    }
    expect((await done).status).toBe('succeeded')
  })
  it('严格并发上限', async () => {
    let active = 0,
      peak = 0
    const registry = new ExecutorRegistry().register('mock', async (ctx) => {
      active++
      peak = Math.max(active, peak)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return ctx.nodeId
    })
    const engine = new WorkflowEngine(registry, { maxConcurrency: 3 })
    const run = await engine.execute(
      engine.createRun(
        def(
          Array.from({ length: 10 }, (_, i) => 'n' + i),
          [],
        ),
      ),
    )
    expect(peak).toBe(3)
    expect(run.status).toBe('succeeded')
  })
  it('错误传播、无关分支完成、成功节点不重跑', async () => {
    const seen: string[] = []
    const registry = new ExecutorRegistry().register('mock', async (ctx) => {
      seen.push(ctx.nodeId)
      if (ctx.nodeId === 'bad') throw Error('boom')
      return 1
    })
    const engine = new WorkflowEngine(registry)
    const id = engine.createRun(def(['bad', 'skipped', 'independent'], [['bad', 'skipped']]))
    const run = await engine.execute(id)
    expect(run.status).toBe('failed')
    expect(run.nodes.bad?.error).toContain('boom')
    expect(run.nodes.skipped?.status).toBe('skipped')
    expect(run.nodes.independent?.status).toBe('succeeded')
    expect(seen).toEqual(['bad', 'independent'])
    expect(await engine.execute(id)).toEqual(run)
    expect(seen).toEqual(['bad', 'independent'])
  })
  it('创建时验证执行器注册、拒绝非 JSON 输出', async () => {
    const registry = new ExecutorRegistry().register('mock', async () => NaN)
    const engine = new WorkflowEngine(registry)
    expect(() => registry.register('mock', async () => 1)).toThrow()
    expect(() =>
      engine.createRun({ id: 'invalid', nodes: [{ id: 'a', executor: 'missing' }], edges: [] }),
    ).toThrow()
    const run = await engine.execute(engine.createRun(def(['a'], [])))
    expect(run.nodes.a?.status).toBe('failed')
  })
  it('重复 execute 拒绝并发同 run，模板与返回快照不泄漏可变引用', async () => {
    const gate = deferred()
    const registry = new ExecutorRegistry().register('mock', async () => {
      await gate.promise
      return 1
    })
    const engine = new WorkflowEngine(registry)
    const definition = def(['a'], [])
    const id = engine.createRun(definition)
    definition.nodes[0]!.executor = 'changed'
    const run = engine.execute(id)
    await expect(engine.execute(id)).rejects.toThrow('正在运行')
    gate.resolve()
    const done = await run
    done.nodes.a!.status = 'failed'
    expect(engine.getRun(id).nodes.a?.status).toBe('succeeded')
  })
})
