import { describe, expect, it } from 'vitest'
import { conditionsMatch } from '../src/router.ts'
import { compileGraph } from '../src/graph.ts'
import { readiness } from '../src/scheduler.ts'
import type { JsonValue, JoinRule, NodeRun } from '../src/types.ts'

describe('安全条件与汇合', () => {
  it('对 JSON 自有属性、数组及深层相等进行判断，不解析表达式', () => {
    const output: JsonValue = {
      kind: 'front',
      data: [{ ok: true }],
      object: { a: 1, b: 2 },
      nil: null,
    }
    expect(conditionsMatch({ op: 'eq', path: ['data', 0, 'ok'], value: true }, output)).toBe(true)
    expect(conditionsMatch({ op: 'eq', path: ['object'], value: { b: 2, a: 1 } }, output)).toBe(
      true,
    )
    expect(conditionsMatch({ op: 'exists', path: ['nil'] }, output)).toBe(true)
    expect(conditionsMatch({ op: 'ne', path: ['missing'], value: 'x' }, output)).toBe(false)
    expect(conditionsMatch({ op: 'exists', path: ['constructor'] }, output)).toBe(false)
    expect(conditionsMatch({ op: 'exists', path: ['__proto__'] }, output)).toBe(false)
    expect(conditionsMatch({ op: 'eq', path: ['kind'], value: 'back' }, output)).toBe(false)
  })
  it.each([
    ['all_success', 'succeeded', 'succeeded', 'ready'],
    ['all_success', 'succeeded', 'skipped', 'skip'],
    ['all_success', 'succeeded', 'failed', 'skip'],
    ['all_done', 'succeeded', 'skipped', 'ready'],
    ['all_done', 'failed', 'skipped', 'ready'],
    ['all_done', 'skipped', 'skipped', 'skip'],
    ['none_failed_min_one_success', 'succeeded', 'skipped', 'ready'],
    ['none_failed_min_one_success', 'succeeded', 'failed', 'skip'],
    ['none_failed_min_one_success', 'skipped', 'skipped', 'skip'],
    ['all_done', 'failed', 'running', 'wait'],
  ] as const)('规则 %s / %s + %s = %s', (join, b, c, expected) => {
    const graph = compileGraph({
      id: 'g',
      nodes: [
        { id: 'b', executor: 'mock' },
        { id: 'c', executor: 'mock' },
        { id: 'd', executor: 'mock', join: join as JoinRule },
      ],
      edges: [
        { from: 'b', to: 'd' },
        { from: 'c', to: 'd' },
      ],
    })
    const nodes: Record<string, NodeRun> = {
      b: { id: 'b', status: b, attempts: 1 },
      c: { id: 'c', status: c, attempts: 1 },
    }
    expect(readiness(graph, 'd', nodes)).toBe(expected)
  })
})
