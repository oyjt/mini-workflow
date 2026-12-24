import { describe, expect, it } from 'vitest'
import { ExecutorRegistry, WorkflowEngine, type WorkflowDefinition } from '../src/index.ts'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}
const node = (id: string) => ({ id, executor: 'mock' })
describe('真实工作流流程控制', () => {
  it('条件 fan-out/fan-in 未选分支及后续跳过，选中分支汇合', async () => {
    const seen: string[] = []
    const engine = new WorkflowEngine(
      new ExecutorRegistry().register('mock', (ctx) => {
        seen.push(ctx.nodeId)
        return ctx.nodeId === 'route' ? { kind: 'front' } : ctx.nodeId
      }),
    )
    const def: WorkflowDefinition = {
      id: 'branch',
      nodes: [
        node('route'),
        node('front'),
        node('back'),
        node('backChild'),
        { ...node('merge'), join: 'none_failed_min_one_success' },
      ],
      edges: [
        { from: 'route', to: 'front', when: { op: 'eq', path: ['kind'], value: 'front' } },
        { from: 'route', to: 'back', when: { op: 'eq', path: ['kind'], value: 'back' } },
        { from: 'back', to: 'backChild' },
        { from: 'front', to: 'merge' },
        { from: 'backChild', to: 'merge' },
      ],
    }
    const run = await engine.execute(engine.createRun(def))
    expect(run.status).toBe('succeeded')
    expect(run.nodes.back?.status).toBe('skipped')
    expect(run.nodes.backChild?.status).toBe('skipped')
    expect(seen).toEqual(['route', 'front', 'merge'])
  })
  it('all_done 允许清理失败分支，但不会掩盖整个工作流失败', async () => {
    const registry = new ExecutorRegistry().register('mock', (ctx) => {
      if (ctx.nodeId === 'a') throw Error('fail')
      return true
    })
    const engine = new WorkflowEngine(registry)
    const run = await engine.execute(
      engine.createRun({
        id: 'cleanup',
        nodes: [node('a'), { ...node('cleanup'), join: 'all_done' }],
        edges: [{ from: 'a', to: 'cleanup' }],
      }),
    )
    expect(run.nodes.cleanup?.status).toBe('succeeded')
    expect(run.status).toBe('failed')
  })
  it('人工审批挂起，重复相同批准幂等、冲突拒绝，恢复不重跑上游', async () => {
    const seen: string[] = []
    const engine = new WorkflowEngine(
      new ExecutorRegistry().register('mock', (ctx) => {
        seen.push(ctx.nodeId)
        return ctx.upstream.approval ?? true
      }),
    )
    const id = engine.createRun({
      id: 'approvalFlow',
      nodes: [node('start'), { id: 'approval', kind: 'approval' }, node('deliver')],
      edges: [
        { from: 'start', to: 'approval' },
        { from: 'approval', to: 'deliver' },
      ],
    })
    const waiting = await engine.execute(id)
    expect(waiting.status).toBe('waiting_approval')
    expect(waiting.nodes.approval?.status).toBe('waiting_approval')
    expect(waiting.nodes.approval?.attempts).toBe(0)
    const decision = { approved: true, output: { ticket: 42 } }
    const firstDecision = engine.approve(id, 'approval', decision)
    expect(engine.approve(id, 'approval', decision)).toEqual(firstDecision)
    expect(() => engine.approve(id, 'approval', { approved: false })).toThrow('已')
    const done = await engine.resume(id)
    expect(done.status).toBe('succeeded')
    expect(done.nodes.deliver?.output).toEqual({ ticket: 42 })
    expect(seen).toEqual(['start', 'deliver'])
    engine.approve(id, 'approval', decision)
    expect(seen).toEqual(['start', 'deliver'])
  })
  it('拒绝人工审批使下游跳过', async () => {
    const engine = new WorkflowEngine(
      new ExecutorRegistry().register('mock', () => {
        throw Error('不应该执行')
      }),
    )
    const id = engine.createRun({
      id: 'deny',
      nodes: [{ id: 'approval', kind: 'approval' }, node('deliver')],
      edges: [{ from: 'approval', to: 'deliver' }],
    })
    await engine.execute(id)
    engine.approve(id, 'approval', { approved: false })
    const done = await engine.resume(id)
    expect(done.status).toBe('failed')
    expect(done.nodes.deliver?.status).toBe('skipped')
  })
  it('暂停不打断运行中的任务，恢复后领取下游', async () => {
    const started = deferred(),
      finish = deferred(),
      seen: string[] = []
    const engine = new WorkflowEngine(
      new ExecutorRegistry().register('mock', async (ctx) => {
        seen.push(ctx.nodeId)
        if (ctx.nodeId === 'a') {
          started.resolve()
          await finish.promise
        }
        return true
      }),
    )
    const id = engine.createRun({
      id: 'pause',
      nodes: [node('a'), node('b')],
      edges: [{ from: 'a', to: 'b' }],
    })
    const active = engine.execute(id)
    await started.promise
    engine.pause(id)
    finish.resolve()
    const paused = await active
    expect(paused.status).toBe('paused')
    expect(paused.nodes.a?.status).toBe('succeeded')
    expect(seen).toEqual(['a'])
    expect((await engine.execute(id)).status).toBe('paused')
    expect((await engine.resume(id)).status).toBe('succeeded')
    expect(seen).toEqual(['a', 'b'])
  })
  it('取消实际传递 AbortSignal，禁止新任务启动', async () => {
    const started = deferred(),
      seen: string[] = []
    const engine = new WorkflowEngine(
      new ExecutorRegistry().register('mock', async (ctx) => {
        seen.push(ctx.nodeId)
        started.resolve()
        await new Promise<void>((_, reject) =>
          ctx.signal.addEventListener('abort', () => reject(Error('cancelled')), { once: true }),
        )
        return true
      }),
      { maxConcurrency: 1 },
    )
    const id = engine.createRun({
      id: 'cancel',
      nodes: [{ ...node('a'), idempotent: true }, node('b')],
      edges: [],
    })
    const active = engine.execute(id)
    await started.promise
    engine.cancel(id)
    const done = await active
    expect(done.status).toBe('cancelled')
    expect(done.nodes.a?.status).toBe('cancelled')
    expect(done.nodes.b?.status).toBe('cancelled')
    expect(seen).toEqual(['a'])
  })
  it('审批完成即唤醒下游，不等无关慢任务结束', async () => {
    const slowStarted = deferred(),
      slowFinish = deferred(),
      after = deferred()
    const engine = new WorkflowEngine(
      new ExecutorRegistry().register('mock', async (ctx) => {
        if (ctx.nodeId === 'slow') {
          slowStarted.resolve()
          await slowFinish.promise
        } else after.resolve()
        return true
      }),
      { maxConcurrency: 2 },
    )
    const id = engine.createRun({
      id: 'approvalConcurrent',
      nodes: [node('slow'), { id: 'approval', kind: 'approval' }, node('after')],
      edges: [{ from: 'approval', to: 'after' }],
    })
    const running = engine.execute(id)
    await slowStarted.promise
    try {
      engine.approve(id, 'approval', { approved: true })
      await Promise.race([
        after.promise,
        new Promise<never>((_, reject) => setTimeout(() => reject(Error('审批未即时唤醒')), 500)),
      ])
    } finally {
      slowFinish.resolve()
    }
    expect((await running).status).toBe('succeeded')
  })
  it('并发槽已满也能登记审批，取消等待审批无需启动执行器', async () => {
    const started = deferred(),
      done = deferred()
    const engine = new WorkflowEngine(
      new ExecutorRegistry().register('mock', async () => {
        started.resolve()
        await done.promise
        return true
      }),
      { maxConcurrency: 1 },
    )
    const id = engine.createRun({
      id: 'full',
      nodes: [node('slow'), { id: 'approval', kind: 'approval' }],
      edges: [],
    })
    const running = engine.execute(id)
    await started.promise
    expect(engine.getRun(id).nodes.approval?.status).toBe('waiting_approval')
    done.resolve()
    expect((await running).status).toBe('waiting_approval')
    expect(engine.cancel(id).status).toBe('cancelled')
    expect(() => engine.approve(id, 'approval', { approved: true })).toThrow()
  })
})
