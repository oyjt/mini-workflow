import { describe, expect, it } from 'vitest'
import { isTerminal, transitionNode, transitionRun } from '../src/state.ts'
import type { NodeRun, WorkflowRun } from '../src/types.ts'

describe('节点和工作流状态机', () => {
  const initial: NodeRun = { id: 'a', status: 'pending', attempts: 0 }
  it('只允许合法迁移，原对象不变', () => {
    const ready = transitionNode(initial, 'ready')
    const running = transitionNode(ready, 'running')
    expect(transitionNode(running, 'succeeded').status).toBe('succeeded')
    expect(initial.status).toBe('pending')
    expect(() => transitionNode(initial, 'succeeded')).toThrow('非法')
    expect(() => transitionNode(transitionNode(running, 'succeeded'), 'ready')).toThrow('非法')
  })
  it('成功/失败/跳过/取消是终态，人工核实不是终态', () => {
    for (const status of ['succeeded', 'failed', 'skipped', 'cancelled'] as const)
      expect(isTerminal(status)).toBe(true)
    for (const status of [
      'pending',
      'ready',
      'running',
      'uncertain',
      'waiting_approval',
      'retry_wait',
    ] as const)
      expect(isTerminal(status)).toBe(false)
  })
  it('工作流非法状态转换被拒绝', () => {
    const run: WorkflowRun = {
      id: 'r',
      status: 'pending',
      definition: { id: 'w', nodes: [], edges: [] },
      input: null,
      nodes: {},
      maxConcurrency: 2,
      createdAt: 0,
      updatedAt: 0,
    }
    expect(transitionRun(run, 'running').status).toBe('running')
    expect(() => transitionRun(run, 'succeeded')).toThrow('非法')
    expect(() =>
      transitionRun(transitionRun(transitionRun(run, 'running'), 'succeeded'), 'running'),
    ).toThrow('非法')
  })
})
