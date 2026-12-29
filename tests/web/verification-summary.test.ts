import { describe, expect, it } from 'vitest'
import { WorkflowEngine } from '../../src/engine.ts'
import { createRegistry } from '../../server/executors.ts'
import { verificationSummary } from '../../web/src/lib/run-metrics.ts'
import type { WorkflowDefinition, WorkflowRun } from '../../src/types.ts'
const report = {
  mode: 'assert',
  passed: true,
  checks: [{ criterion: '正文', passed: true, reason: '满足', evidence: '正文' }],
}
function snapshot(count = 2, conditional = false): WorkflowRun {
  const engine = new WorkflowEngine(createRegistry(null))
  const definition: WorkflowDefinition = {
    id: 'verify-summary',
    nodes: [
      { id: 'source', executor: 'task', idempotent: true },
      ...Array.from({ length: count }, (_, i) => ({
        id: 'v' + i,
        executor: 'verify',
        config: { mode: 'assert', assertions: [{ label: '正文', path: [], op: 'exists' }] },
      })),
    ],
    edges: Array.from({ length: count }, (_, i) => ({
      from: 'source',
      to: 'v' + i,
      ...(conditional && i === 1
        ? { when: { op: 'eq' as const, path: ['selected'], value: true } }
        : {}),
    })),
  }
  return engine.getRun(engine.createRun(definition))
}
function success(run: WorkflowRun, id: string) {
  Object.assign(run.nodes[id]!, { status: 'succeeded', output: report })
}
describe('冻结 Verify 汇总', () => {
  it('无 Verify，即使普通 Task 输出验收形状也不计入', () => {
    const run = snapshot(0)
    success(run, 'source')
    expect(verificationSummary(run)).toMatchObject({ label: '未配置验收', total: 0, passed: 0 })
  })
  it('单节点/多节点全部通过，而 pending/running 不会提前通过', () => {
    const one = snapshot(1)
    success(one, 'source')
    success(one, 'v0')
    expect(verificationSummary(one)).toMatchObject({ label: '验收通过', passed: 1, total: 1 })
    const run = snapshot()
    expect(verificationSummary(run).label).toBe('待验收')
    success(run, 'source')
    success(run, 'v0')
    expect(verificationSummary(run)).toMatchObject({ label: '验收中', passed: 1, total: 2 })
    run.nodes.v1!.status = 'running'
    expect(verificationSummary(run).label).toBe('验收中')
    success(run, 'v1')
    expect(verificationSummary(run)).toMatchObject({ label: '验收通过', passed: 2, total: 2 })
  })
  it('业务失败优先，协议/model/input/timeout/uncertain 为异常且不提前通过', () => {
    const run = snapshot()
    success(run, 'source')
    success(run, 'v0')
    for (const code of ['invalid_output', 'model_error', 'input_error', 'timeout']) {
      Object.assign(run.nodes.v1!, { status: 'failed', failure: { code } })
      expect(verificationSummary(run).label).toBe('验收执行异常')
    }
    Object.assign(run.nodes.v1!, { status: 'uncertain' })
    expect(verificationSummary(run).label).toBe('验收执行异常')
    Object.assign(run.nodes.v0!, {
      status: 'failed',
      failure: { code: 'acceptance_failed', detail: { ...report, passed: false } },
    })
    expect(verificationSummary(run).label).toBe('验收未通过')
  })
  it('确定未激活的分支不进入分母；失败阻断的 skipped 不视为通过；全跳过/取消未验收', () => {
    const run = snapshot(2, true)
    success(run, 'source')
    success(run, 'v0')
    run.nodes.v1!.status = 'skipped'
    expect(verificationSummary(run)).toMatchObject({
      label: '验收通过',
      total: 1,
      skipped: 1,
      passed: 1,
    })
    run.nodes.source!.status = 'failed'
    expect(verificationSummary(run)).toMatchObject({ label: '未验收', total: 2, passed: 1 })
    run.nodes.v0!.status = 'skipped'
    expect(verificationSummary(run).label).toBe('未验收')
    success(run, 'source')
    expect(verificationSummary(run)).toMatchObject({ label: '验收已跳过', passed: 0, skipped: 2 })
    run.nodes.v0!.status = 'cancelled'
    run.nodes.v1!.status = 'cancelled'
    run.status = 'cancelled'
    expect(verificationSummary(run).label).toBe('验收已取消')
    // 已经完成全部 Verify 后取消人工审批，也不能视为整体通过。
    success(run, 'v0')
    success(run, 'v1')
    expect(verificationSummary(run)).toMatchObject({ label: '验收已取消', passed: 2, total: 2 })
    run.status = 'running'
    run.cancelRequested = true
    expect(verificationSummary(run).label).toBe('验收已取消')
  })
  it('同一冻结快照序列化、刷新及返工引用不影响汇总', () => {
    const run = snapshot()
    success(run, 'source')
    success(run, 'v0')
    expect(verificationSummary(JSON.parse(JSON.stringify(run)))).toEqual(verificationSummary(run))
  })
})
