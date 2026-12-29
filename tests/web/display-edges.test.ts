import { expect, it } from 'vitest'
import { buildBuiltinDocument } from '../../server/ai.ts'
import { redundantDisplayEdges } from '../../studio/display-edges.ts'
import { layoutNodes } from '../../web/src/lib/layout.ts'
import { fromFlow, toFlow } from '../../web/src/lib/adapter.ts'
import type { EdgeDefinition, NodeDefinition } from '../../src/types.ts'

it('公众号事实模板仅折叠六条跨层直连；生成与两种自动布局保持完整定义及证据绑定', () => {
  const doc = buildBuiltinDocument('content', false, '请生成小米汽车近期公开事实的公众号文章', true)
  const original = structuredClone(doc.definition)
  const folded = redundantDisplayEdges(original.nodes, original.edges)
  expect([...folded].sort()).toEqual([
    'draft:revision',
    'facts:draft',
    'facts:reviewer',
    'facts:revision',
    'facts:verify',
    'revision:end',
  ])
  expect(original.edges).toHaveLength(13)
  expect(new Set(Object.values(doc.layout.nodes).map((p) => p.x)).size).toBe(1)
  const flow = toFlow(doc)
  for (const direction of ['TB', 'LR'] as const) {
    const nodes = layoutNodes(flow.nodes, flow.edges, direction)
    expect(new Set(nodes.map((n) => (direction === 'TB' ? n.position.x : n.position.y))).size).toBe(
      1,
    )
    expect(
      fromFlow(original.id, doc.name, doc.version, { ...flow, nodes }, direction).definition,
    ).toEqual(original)
  }
  expect(doc.definition).toEqual(original)
})
it('条件、非全成功汇合及真正并行分支不会误折叠', () => {
  const nodes: NodeDefinition[] = ['start', 'a', 'b', 'end'].map((id) => ({ id, executor: 'task' }))
  const edges: EdgeDefinition[] = [
    { from: 'start', to: 'a' },
    { from: 'start', to: 'b' },
    { from: 'a', to: 'end' },
    { from: 'b', to: 'end' },
  ]
  expect(redundantDisplayEdges(nodes, edges).size).toBe(0)
  const direct = { from: 'start', to: 'end' }
  expect([...redundantDisplayEdges(nodes, [...edges, direct])]).toEqual(['start:end'])
  // 所有备选路径含条件或非 all_success 汇合，不能隐藏直接依赖。
  const conditional = [
    { ...edges[0]!, when: { op: 'exists' as const, path: ['x'] } },
    ...edges.slice(1),
    direct,
  ]
  const variants = nodes.map((n) => (n.id === 'b' ? { ...n, join: 'all_done' as const } : n))
  expect(redundantDisplayEdges(variants, conditional).size).toBe(0)
  expect(
    redundantDisplayEdges(
      nodes.map((n) =>
        n.id === 'end' ? { ...n, join: 'none_failed_min_one_success' as const } : n,
      ),
      [...edges, direct],
    ).size,
  ).toBe(0)
  expect(
    redundantDisplayEdges(nodes, [...edges, { ...direct, when: { op: 'exists', path: ['x'] } }])
      .size,
  ).toBe(0)
})
