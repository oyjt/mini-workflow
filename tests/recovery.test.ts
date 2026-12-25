import { it, expect } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  ExecutorRegistry,
  SQLiteStore,
  WorkflowEngine,
  UncertainExecutionError,
  type WorkflowRun,
  type WorkflowEvent,
} from '../src/index.ts'

const fixture = fileURLToPath(new URL('./fixtures/crash-worker.ts', import.meta.url))
function child(dir: string, mode: string, scenario: string) {
  const result = spawnSync(process.execPath, [fixture, mode, dir, scenario], {
    encoding: 'utf8',
    timeout: 10000,
  })
  if (result.error) throw result.error
  return result
}
function parsed<T>(result: ReturnType<typeof child>): T {
  expect(result.status, result.stderr).toBe(0)
  return JSON.parse(result.stdout) as T
}
const lines = (path: string) => readFileSync(path, 'utf8').trim().split('\n')
it('真正 SIGKILL 后独立进程恢复：已成功前置只执行一次、未知副作用不重放、人工核实后交付', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mw-crash-'))
  try {
    const first = child(dir, 'start', 'nonIdempotent')
    expect(first.signal, first.stderr).toBe('SIGKILL')
    expect(lines(join(dir, 'prepare.txt'))).toEqual(['prepare'])
    expect(lines(join(dir, 'effect.txt'))).toEqual(['applied'])
    const recovered = parsed<{ interrupted: string[]; run: WorkflowRun }>(
      child(dir, 'recover', 'nonIdempotent'),
    )
    expect(recovered.interrupted).toContain(recovered.run.id)
    expect(recovered.run.status).toBe('uncertain')
    expect(recovered.run.nodes.prepare?.status).toBe('succeeded')
    expect(recovered.run.nodes.effect?.attemptHistory?.map((a) => a.status)).toEqual(['uncertain'])
    expect(recovered.run.nodes.effect?.attempts).toBe(1)
    expect(lines(join(dir, 'effect.txt'))).toEqual(['applied'])
    expect(existsSync(join(dir, 'deliver.txt'))).toBe(false)
    const done = parsed<WorkflowRun>(child(dir, 'reconcile', 'nonIdempotent'))
    expect(done.status).toBe('succeeded')
    expect(done.nodes.effect?.output).toEqual({ receipt: 'verified' })
    expect(done.nodes.effect?.attemptHistory?.[0]?.status).toBe('uncertain')
    expect(lines(join(dir, 'effect.txt'))).toEqual(['applied'])
    expect(lines(join(dir, 'prepare.txt'))).toEqual(['prepare'])
    expect(lines(join(dir, 'deliver.txt'))).toEqual(['deliver'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 30000)

it('真正 SIGKILL 后幂等任务重试使用相同外部 key，外部唯一写入只发生一次', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mw-idempotent-'))
  try {
    expect(child(dir, 'start', 'idempotent').signal).toBe('SIGKILL')
    const { run } = parsed<{ run: WorkflowRun }>(child(dir, 'recover', 'idempotent'))
    expect(run.status).toBe('succeeded')
    expect(run.nodes.effect?.attemptHistory?.map((a) => a.status)).toEqual([
      'uncertain',
      'succeeded',
    ])
    expect(new Set(run.nodes.effect?.attemptHistory?.map((a) => a.idempotencyKey)).size).toBe(1)
    expect(lines(join(dir, 'invocations.txt'))).toEqual(['1', '2'])
    expect(readdirSync(dir).filter((name) => name.startsWith('effect-'))).toHaveLength(1)
    expect(lines(join(dir, 'prepare.txt'))).toEqual(['prepare'])
    expect(lines(join(dir, 'deliver.txt'))).toEqual(['deliver'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('审批决定提交后杀进程，再启动重复同一批准只保存一次且下游只执行一次', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mw-approval-crash-'))
  try {
    const waiting = parsed<WorkflowRun>(child(dir, 'start', 'approval'))
    expect(waiting.status).toBe('waiting_approval')
    expect(child(dir, 'approve-kill', 'approval').signal).toBe('SIGKILL')
    const { run, events } = parsed<{ run: WorkflowRun; events: WorkflowEvent[] }>(
      child(dir, 'approve-resume', 'approval'),
    )
    expect(run.status).toBe('succeeded')
    expect(events.filter((e) => e.type === 'approval_decided')).toHaveLength(1)
    expect(lines(join(dir, 'prepare.txt'))).toEqual(['prepare'])
    expect(lines(join(dir, 'deliver.txt'))).toEqual(['deliver'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('活调度器的运行不能被标成中断恢复；直接核实非未知节点拒绝', async () => {
  const store = new SQLiteStore(':memory:')
  try {
    const engine = new WorkflowEngine(
      new ExecutorRegistry().register('mock', () => true),
      { store },
    )
    const id = engine.createRun({ id: 'live', nodes: [{ id: 'a', executor: 'mock' }], edges: [] })
    expect(() => engine.recover(id)).toThrow()
    expect(() =>
      engine.reconcile(id, 'a', { action: 'succeeded', reason: '不应允许', output: true }),
    ).toThrow()
    expect((await engine.execute(id)).status).toBe('succeeded')
  } finally {
    store.close()
  }
})

it('未知效果须显式核实：重复核实幂等，显式授权重跑一次不扩自动重试预算', async () => {
  const engine = new WorkflowEngine(
    new ExecutorRegistry().register('mock', (ctx) => {
      if (ctx.attempt === 1) throw new UncertainExecutionError('response lost')
      return 42
    }),
  )
  const id = engine.createRun({ id: 'manual', nodes: [{ id: 'a', executor: 'mock' }], edges: [] })
  expect((await engine.execute(id)).status).toBe('uncertain')
  const decision = { action: 'retry' as const, reason: '已人工确认没有外部效果，允许再执行' }
  engine.reconcile(id, 'a', decision)
  const events = engine.store.events(id).length
  engine.reconcile(id, 'a', decision)
  expect(engine.store.events(id).length).toBe(events)
  const done = await engine.resume(id)
  expect(done.status).toBe('succeeded')
  expect(done.nodes.a?.attempts).toBe(2)
})

it('幂等任务再次 SIGKILL 导致预算耗尽时仍需人工核实，不进行第三次尝试', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mw-exhausted-'))
  try {
    expect(child(dir, 'start', 'idempotent').signal).toBe('SIGKILL')
    expect(child(dir, 'recover-kill', 'idempotent').signal).toBe('SIGKILL')
    const { run } = parsed<{ run: WorkflowRun }>(child(dir, 'recover', 'idempotent'))
    expect(run.status).toBe('uncertain')
    expect(run.nodes.effect?.attempts).toBe(2)
    expect(run.nodes.effect?.attemptHistory?.map((a) => a.status)).toEqual([
      'uncertain',
      'uncertain',
    ])
    expect(lines(join(dir, 'invocations.txt'))).toEqual(['1', '2'])
    expect(readdirSync(dir).filter((name) => name.startsWith('effect-'))).toHaveLength(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('非幂等任务取消后仍需核实，不能用取消来清掉未知效果', async () => {
  let started!: () => void
  const ready = new Promise<void>((r) => {
    started = r
  })
  const engine = new WorkflowEngine(
    new ExecutorRegistry().register('mock', async (ctx) => {
      started()
      await new Promise<void>((_, reject) =>
        ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true }),
      )
      return null
    }),
    { maxConcurrency: 1 },
  )
  const id = engine.createRun({
    id: 'cancelUnknown',
    nodes: [
      { id: 'a', executor: 'mock' },
      { id: 'b', executor: 'mock' },
    ],
    edges: [{ from: 'a', to: 'b' }],
  })
  const running = engine.execute(id)
  await ready
  engine.cancel(id)
  expect((await running).status).toBe('uncertain')
  expect((await engine.resume(id)).status).toBe('uncertain')
  expect(() => engine.reconcile(id, 'a', { action: 'retry', reason: '取消后不能再开始' })).toThrow(
    '取消',
  )
  const confirmed = engine.reconcile(id, 'a', {
    action: 'succeeded',
    output: { receipt: 1 },
    reason: '已核实外部回执',
  })
  expect(confirmed.status).toBe('cancelled')
  expect(confirmed.nodes.a?.status).toBe('succeeded')
  expect(confirmed.nodes.b?.status).toBe('cancelled')
  expect(confirmed.nodes.a?.attemptHistory?.[0]?.status).toBe('uncertain')
})

it('SQLite 活 run 期间拒绝 close 和恢复，不能提前释放唯一 owner', async () => {
  const store = new SQLiteStore(':memory:')
  let started!: () => void, release!: () => void
  const ready = new Promise<void>((r) => {
      started = r
    }),
    gate = new Promise<void>((r) => {
      release = r
    })
  const engine = new WorkflowEngine(
    new ExecutorRegistry().register('mock', async () => {
      started()
      await gate
      return true
    }),
    { store },
  )
  const id = engine.createRun({ id: 'owner', nodes: [{ id: 'a', executor: 'mock' }], edges: [] })
  const active = engine.execute(id)
  try {
    await ready
    expect(() => store.close()).toThrow('活动运行')
    expect(() => engine.recover(id)).toThrow('活动')
  } finally {
    release()
    await active
    store.close()
  }
})
