import { describe, expect, it } from 'vitest'
import { compileGraph } from '../src/graph.ts'
import { workflowSchema } from '../src/schema.ts'

const node = (id: string) => ({ id, executor: 'mock' })
const edge = (from: string, to: string) => ({ from, to })
describe('DAG 校验及索引', () => {
  const diamond = {
    id: 'diamond',
    nodes: ['a', 'b', 'c', 'd'].map(node),
    edges: [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')],
  }
  it('菱形 DAG 的确定性拓扑序及双向依赖索引', () => {
    const graph = compileGraph(diamond)
    expect(graph.order).toEqual(['a', 'b', 'c', 'd'])
    expect(graph.incoming.get('d')?.map((e) => e.from)).toEqual(['b', 'c'])
    expect(graph.outgoing.get('a')?.map((e) => e.to)).toEqual(['b', 'c'])
    expect(graph.nodes.get('a')?.executor).toBe('mock')
    expect(graph.incoming.get('a')).toEqual([])
  })
  it('独立根节点与无边图合法', () => {
    expect(
      compileGraph({ id: 'independent', nodes: [node('b'), node('a')], edges: [] }).order,
    ).toEqual(['b', 'a'])
  })
  it.each([
    { name: '空图', definition: { id: 'empty', nodes: [], edges: [] } },
    { name: '重复节点', definition: { ...diamond, nodes: [node('a'), node('a')], edges: [] } },
    { name: '未知端点', definition: { ...diamond, edges: [edge('a', 'missing')] } },
    { name: '重复边', definition: { ...diamond, edges: [edge('a', 'b'), edge('a', 'b')] } },
    { name: '自环', definition: { ...diamond, edges: [edge('a', 'a')] } },
    {
      name: '三节点环',
      definition: { ...diamond, edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'a')] },
    },
    { name: '危险键', definition: { id: 'x', nodes: [node('__proto__')], edges: [] } },
  ])('拒绝 $name', ({ definition }) => expect(() => compileGraph(definition)).toThrow())
  it('拒绝任意可执行表达式或未知规则字段', () => {
    expect(
      workflowSchema.safeParse({
        ...diamond,
        edges: [{ from: 'a', to: 'b', when: { expr: 'evil()' } }],
      }).success,
    ).toBe(false)
  })
  it('验证解析产生独立定义快照', () => {
    const def = structuredClone(diamond),
      graph = compileGraph(def)
    def.nodes[0]!.executor = 'changed'
    expect(graph.nodes.get('a')?.executor).toBe('mock')
  })
})
