import { it, expect } from 'vitest'
import { SQLiteStore } from '../src/index.ts'
import { codingWorkflow, createMockCodingEngine } from '../examples/coding-workflow.ts'

it('完整研发 DAG：前后端并行、CR 测试等待汇合，人工批准前不得交付', async () => {
  const trace: string[] = [],
    store = new SQLiteStore(':memory:')
  try {
    const engine = createMockCodingEngine(store, trace)
    const id = engine.createRun(codingWorkflow, { goal: '实现一个登录页面' })
    const waiting = await engine.execute(id)
    expect(waiting.status).toBe('waiting_approval')
    for (const step of [
      'requirements',
      'design',
      'planning',
      'frontend',
      'backend',
      'review',
      'test',
    ])
      expect(waiting.nodes[step]?.status).toBe('succeeded')
    expect(waiting.nodes.approval?.status).toBe('waiting_approval')
    expect(waiting.nodes.delivery?.status).toBe('pending')
    expect(trace.indexOf('start:frontend')).toBeLessThan(trace.indexOf('end:backend'))
    expect(trace.indexOf('start:backend')).toBeLessThan(trace.indexOf('end:frontend'))
    expect(trace.indexOf('start:review')).toBeGreaterThan(
      Math.max(trace.indexOf('end:frontend'), trace.indexOf('end:backend')),
    )
    engine.approve(id, 'approval', { approved: true, output: { decision: '交付' } })
    const done = await engine.resume(id)
    expect(done.status).toBe('succeeded')
    expect(done.nodes.delivery?.attempts).toBe(1)
    expect(done.nodes.delivery?.output).toMatchObject({
      role: 'delivery',
      upstream: { approval: { decision: '交付' } },
    })
  } finally {
    store.close()
  }
})

it('研发审批拒绝则不能交付', async () => {
  const engine = createMockCodingEngine()
  const id = engine.createRun(codingWorkflow, { goal: '拒绝验证' })
  await engine.execute(id)
  engine.approve(id, 'approval', { approved: false })
  const done = await engine.resume(id)
  expect(done.status).toBe('failed')
  expect(done.nodes.delivery?.status).toBe('skipped')
})
