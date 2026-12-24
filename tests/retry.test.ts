import { it, expect } from 'vitest'
import {
  WorkflowEngine,
  ExecutorRegistry,
  RetryableError,
  UncertainExecutionError,
  retryDelay,
} from '../src/index.ts'
import type { NodeDefinition } from '../src/index.ts'

const node = (id: string, options: Partial<NodeDefinition> = {}): NodeDefinition => ({
  id,
  executor: 'mock',
  ...options,
})
it('指数退避计算/封顶，attempt 从 1 开始', () => {
  const policy = { maxAttempts: 5, initialDelayMs: 10, multiplier: 2, maxDelayMs: 25 }
  expect([1, 2, 3, 4].map((n) => retryDelay(policy, n))).toEqual([10, 20, 25, 25])
})
it('idempotent 失败有界自动重试，稳定键、逐次 attempt 记录；退避不占并发槽', async () => {
  const order: string[] = [],
    keys: string[] = [],
    times: number[] = []
  const registry = new ExecutorRegistry().register('mock', (ctx) => {
    order.push(ctx.nodeId + ':' + ctx.attempt)
    if (ctx.nodeId === 'retriable') {
      keys.push(ctx.idempotencyKey)
      times.push(Date.now())
      if (ctx.attempt < 3) throw Error('retry')
    }
    return true
  })
  const engine = new WorkflowEngine(registry, { maxConcurrency: 1 })
  const id = engine.createRun({
    id: 'retry',
    nodes: [
      node('retriable', {
        idempotent: true,
        retry: { maxAttempts: 3, initialDelayMs: 30, multiplier: 2 },
      }),
      node('other'),
    ],
    edges: [],
  })
  const run = await engine.execute(id)
  expect(run.status).toBe('succeeded')
  expect(order).toEqual(['retriable:1', 'other:1', 'retriable:2', 'retriable:3'])
  expect(new Set(keys).size).toBe(1)
  expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(25)
  expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(55)
  expect(run.nodes.retriable?.attemptHistory?.map((a) => a.status)).toEqual([
    'failed',
    'failed',
    'succeeded',
  ])
  expect(engine.store.events(id).filter((e) => e.type === 'attempt_started')).toHaveLength(4)
})
it('非幂等异常默认不盲目重试；明确未执行副作用的 RetryableError 才允许', async () => {
  const registry = new ExecutorRegistry().register('mock', (ctx) => {
    if (ctx.nodeId === 'ordinary') throw Error('known failure')
    if (ctx.nodeId === 'unknown') throw new UncertainExecutionError('external response lost')
    if (ctx.attempt === 1) throw new RetryableError('preflight failed before side effect')
    return true
  })
  const engine = new WorkflowEngine(registry)
  const retry = { maxAttempts: 2, initialDelayMs: 1 }
  const a = await engine.execute(
    engine.createRun({ id: 'ordinary', nodes: [node('ordinary', { retry })], edges: [] }),
  )
  expect(a.nodes.ordinary?.attempts).toBe(1)
  expect(a.status).toBe('failed')
  const b = await engine.execute(
    engine.createRun({ id: 'explicit', nodes: [node('preflight', { retry })], edges: [] }),
  )
  expect(b.nodes.preflight?.attempts).toBe(2)
  expect(b.status).toBe('succeeded')
  const c = await engine.execute(
    engine.createRun({ id: 'unknown', nodes: [node('unknown', { retry })], edges: [] }),
  )
  expect(c.nodes.unknown?.attempts).toBe(1)
  expect(c.status).toBe('uncertain')
})
it('超时时通过实际 AbortSignal 协作取消，幂等重试耗尽、非幂等结果未知', async () => {
  let aborts = 0
  const registry = new ExecutorRegistry().register('mock', async (ctx) => {
    await new Promise<void>((_, reject) =>
      ctx.signal.addEventListener(
        'abort',
        () => {
          aborts++
          reject(ctx.signal.reason)
        },
        { once: true },
      ),
    )
    return null
  })
  const engine = new WorkflowEngine(registry)
  const policy = { maxAttempts: 2, initialDelayMs: 1 }
  const a = await engine.execute(
    engine.createRun({
      id: 'idempotent',
      nodes: [node('timed', { idempotent: true, timeoutMs: 15, retry: policy })],
      edges: [],
    }),
  )
  expect(a.status).toBe('failed')
  expect(a.nodes.timed?.attempts).toBe(2)
  expect(a.nodes.timed?.error).toContain('超时')
  const b = await engine.execute(
    engine.createRun({
      id: 'nonIdempotent',
      nodes: [node('timed', { timeoutMs: 15, retry: policy })],
      edges: [],
    }),
  )
  expect(b.status).toBe('uncertain')
  expect(b.nodes.timed?.attempts).toBe(1)
  expect(aborts).toBe(3)
})
it('暂停唤醒退避等待；取消不再启动下一尝试', async () => {
  const engine = new WorkflowEngine(
    new ExecutorRegistry().register('mock', () => {
      throw Error('fail')
    }),
  )
  const id = engine.createRun({
    id: 'pauseRetry',
    nodes: [node('a', { idempotent: true, retry: { maxAttempts: 3, initialDelayMs: 5000 } })],
    edges: [],
  })
  const active = engine.execute(id)
  for (let i = 0; i < 100 && engine.getRun(id).nodes.a?.status !== 'retry_wait'; i++)
    await new Promise((r) => setTimeout(r, 2))
  expect(engine.getRun(id).nodes.a?.status).toBe('retry_wait')
  engine.pause(id)
  expect((await active).status).toBe('paused')
  expect(engine.cancel(id).status).toBe('cancelled')
  expect(engine.getRun(id).nodes.a?.attempts).toBe(1)
})
