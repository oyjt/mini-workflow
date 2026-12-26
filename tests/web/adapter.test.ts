import { describe, it, expect } from 'vitest'
import { defaultNode, emptyDocument, validateDocument, branchRule } from '../../studio/document.ts'
import { toFlow, fromFlow, connectionError } from '../../web/src/lib/adapter.ts'
import { useEditorStore } from '../../web/src/stores/editor-store.ts'
describe('图编辑领域适配', () => {
  it('保留完整定义、条件、重试、位置及视口，忽略临时状态', () => {
    const doc = emptyDocument('example')
    expect(doc.layout.direction).toBe('TB')
    doc.definition.nodes.splice(1, 0, {
      ...defaultNode('task', 'task'),
      retry: { maxAttempts: 3 },
      timeoutMs: 1000,
      join: 'all_done',
    })
    doc.meta.task = { type: 'task', title: '任务' }
    doc.layout.nodes.task = { x: 123, y: 45 }
    doc.definition.edges = [
      { from: 'start', to: 'task', when: { op: 'exists', path: ['input'] } },
      { from: 'task', to: 'end' },
    ]
    const flow = toFlow(doc)
    flow.nodes[0]!.selected = true
    flow.nodes[0]!.dragging = true
    flow.nodes[0]!.measured = { width: 100, height: 100 }
    expect(fromFlow('example', doc.name, 0, flow, doc.layout.direction ?? 'TB')).toEqual(doc)
    const horizontal = { ...doc, layout: { ...doc.layout, direction: 'LR' as const } }
    expect(fromFlow('example', doc.name, 0, toFlow(horizontal), 'LR')).toEqual(horizontal)
    expect(validateDocument(doc).definition.edges[0]?.when).toEqual({
      op: 'exists',
      path: ['input'],
    })
  })
  it('阻止重复、非法端口、自环和环路', () => {
    const doc = emptyDocument('test')
    doc.definition.nodes = [defaultNode('task', 'a'), defaultNode('task', 'b')]
    doc.meta = { a: { type: 'task', title: 'A' }, b: { type: 'task', title: 'B' } }
    doc.layout.nodes = { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }
    doc.definition.edges = [{ from: 'a', to: 'b' }]
    const f = toFlow(doc),
      connect = (source: string, target: string, sourceHandle = 'out') =>
        connectionError({ source, target, sourceHandle, targetHandle: 'in' }, f.nodes, f.edges)
    expect(connect('a', 'b')).toContain('重复')
    expect(connect('b', 'a')).toContain('循环')
    expect(connect('a', 'a')).toBeTruthy()
    expect(connect('a', 'b', 'false')).toContain('端口')
  })
  it('条件端口往返、不合法条件拒绝', () => {
    const doc = emptyDocument('condition')
    doc.definition.nodes = [
      defaultNode('condition', 'c'),
      defaultNode('task', 'yes'),
      defaultNode('task', 'no'),
    ]
    doc.meta = {
      c: { type: 'condition', title: '条件' },
      yes: { type: 'task', title: '通过' },
      no: { type: 'task', title: '拒绝' },
    }
    doc.layout.nodes = { c: { x: 0, y: 0 }, yes: { x: 100, y: 0 }, no: { x: 100, y: 100 } }
    doc.definition.edges = [
      { from: 'c', to: 'yes', when: branchRule('true') },
      { from: 'c', to: 'no', when: branchRule('false') },
    ]
    const f = toFlow(doc)
    expect(f.edges.map((e) => e.sourceHandle)).toEqual(['true', 'false'])
    expect(
      validateDocument(fromFlow('condition', doc.name, 0, f, doc.layout.direction ?? 'TB'))
        .definition.edges,
    ).toEqual(doc.definition.edges)
    doc.definition.edges[0] = { from: 'c', to: 'yes' }
    expect(() => validateDocument(doc)).toThrow('分支')
  })
  it('Zustand 删除节点同时删除连线，选中不标脏', () => {
    const s = useEditorStore.getState()
    s.load(emptyDocument('test'))
    s.changeNodes([{ type: 'select', id: 'start', selected: true }])
    expect(useEditorStore.getState().dirty).toBe(false)
    s.remove('start')
    expect(useEditorStore.getState().edges).toHaveLength(0)
    expect(useEditorStore.getState().dirty).toBe(true)
  })
})
