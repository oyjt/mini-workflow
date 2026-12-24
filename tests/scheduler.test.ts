import { describe, expect, it } from 'vitest'
import { ReadyQueue, readiness } from '../src/scheduler.ts'
import { compileGraph } from '../src/graph.ts'
import type { NodeRun } from '../src/types.ts'
describe('Ready Queue 与依赖判断', () => {
  it('FIFO 入队去重', () => {
    const queue = new ReadyQueue()
    queue.push('a')
    queue.push('b')
    queue.push('a')
    expect(queue.size).toBe(2)
    expect([queue.pop(), queue.pop(), queue.pop()]).toEqual(['a', 'b', undefined])
  })
  const graph = compileGraph({
    id: 'diamond',
    nodes: ['a', 'b', 'c', 'd'].map((id) => ({ id, executor: 'mock' })),
    edges: [
      { from: 'a', to: 'b' },
      { from: 'a', to: 'c' },
      { from: 'b', to: 'd' },
      { from: 'c', to: 'd' },
    ],
  })
  const rows = (b: NodeRun['status'], c: NodeRun['status']): Record<string, NodeRun> => ({
    a: { id: 'a', status: 'succeeded', attempts: 1 },
    b: { id: 'b', status: b, attempts: 1 },
    c: { id: 'c', status: c, attempts: 1 },
    d: { id: 'd', status: 'pending', attempts: 0 },
  })
  it('根节点就绪、汇合等待所有前驱终态', () => {
    expect(readiness(graph, 'a', rows('pending', 'pending'))).toBe('ready')
    expect(readiness(graph, 'd', rows('succeeded', 'running'))).toBe('wait')
    expect(readiness(graph, 'd', rows('succeeded', 'succeeded'))).toBe('ready')
    expect(readiness(graph, 'd', rows('failed', 'running'))).toBe('wait')
    expect(readiness(graph, 'd', rows('failed', 'succeeded'))).toBe('skip')
  })
})
