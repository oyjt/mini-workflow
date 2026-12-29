import { describe, it, expect } from 'vitest'
import { defaultNode, emptyDocument, validateDocument } from '../../studio/document.ts'
import { useEditorStore } from '../../web/src/stores/editor-store.ts'
describe('编辑器历史', () => {
  it('拖拽仅记录一次，选择/测量/视口不进入历史', () => {
    const s = useEditorStore.getState()
    const initial = emptyDocument('history')
    s.load(initial)
    s.changeNodes([{ type: 'select', id: 'start', selected: true }])
    s.setViewport({ x: 10, y: 15, zoom: 1 })
    s.changeNodes([{ type: 'position', id: 'start', position: { x: 200, y: 200 }, dragging: true }])
    s.changeNodes([{ type: 'position', id: 'start', position: { x: 250, y: 250 }, dragging: true }])
    s.changeNodes([
      { type: 'position', id: 'start', position: { x: 260, y: 260 }, dragging: false },
    ])
    expect(useEditorStore.getState().past).toHaveLength(1)
    s.undo()
    expect(useEditorStore.getState().nodes[0]?.position).toEqual(initial.layout.nodes.start)
    expect(useEditorStore.getState().viewport.x).toBe(10)
    s.redo()
    expect(useEditorStore.getState().nodes[0]?.position).toEqual({ x: 260, y: 260 })
  })
  it('多选复制粘贴、批量删除和布局均可撤销', () => {
    const s = useEditorStore.getState()
    s.load(emptyDocument('history'))
    s.changeNodes([
      { type: 'select', id: 'start', selected: true },
      { type: 'select', id: 'end', selected: true },
    ])
    s.copy()
    s.paste()
    expect(useEditorStore.getState().nodes).toHaveLength(4)
    expect(useEditorStore.getState().edges).toHaveLength(2)
    s.deleteSelection()
    expect(useEditorStore.getState().nodes).toHaveLength(2)
    s.undo()
    expect(useEditorStore.getState().nodes).toHaveLength(4)
    s.layout('LR')
    expect(useEditorStore.getState().direction).toBe('LR')
    const nodes = useEditorStore.getState().nodes
    expect(nodes.find((n) => n.id === 'end')!.position.x).toBeGreaterThan(
      nodes.find((n) => n.id === 'start')!.position.x,
    )
    s.undo()
    expect(useEditorStore.getState().direction).toBe('TB')
  })
  it('历史数量有界, 重做在新编辑后清空', () => {
    const s = useEditorStore.getState()
    s.load(emptyDocument('limit'))
    for (let i = 0; i < 65; i++) s.rename('name' + i)
    expect(useEditorStore.getState().past).toHaveLength(50)
    s.undo()
    expect(useEditorStore.getState().future).toHaveLength(1)
    s.rename('new')
    expect(useEditorStore.getState().future).toHaveLength(0)
  })
})

it('在线路中插入节点并原子撤销，保留合法 DAG', () => {
  const s = useEditorStore.getState()
  s.load(emptyDocument('insert'))
  s.insertOnEdge('start:end', 'agent')
  const doc = s.document()
  expect(doc.definition.nodes).toHaveLength(3)
  expect(doc.definition.edges).toHaveLength(2)
  expect(useEditorStore.getState().past).toHaveLength(1)
  expect(doc.definition.nodes.some((n) => n.executor === 'agent' && !n.idempotent)).toBe(true)
  s.undo()
  expect(s.document().definition.edges).toEqual([{ from: 'start', to: 'end' }])
})

it('首次居中仅改变视图，手动视口调整仍标记待保存', () => {
  const s = useEditorStore.getState()
  s.load(emptyDocument('fit'))
  s.setViewport({ x: 160, y: 150, zoom: 1 }, false)
  expect(useEditorStore.getState().dirty).toBe(false)
  expect(useEditorStore.getState().viewport).toEqual({ x: 160, y: 150, zoom: 1 })
  s.setViewport({ x: 300, y: 250, zoom: 1.1 })
  expect(useEditorStore.getState().dirty).toBe(true)
})

it('复制有字段绑定和返工目标的节点组，仅重映射真实配置引用', () => {
  const s = useEditorStore.getState()
  const doc = emptyDocument('copy-bindings')
  doc.definition.nodes = [
    defaultNode('agent', 'writer'),
    {
      ...defaultNode('agent', 'reviewer'),
      config: {
        prompt: '{{upstream.writer}} 原始文字',
        bindings: [{ name: 'draft', source: 'upstream', nodeId: 'writer', path: ['text'] }],
      },
    },
    {
      ...defaultNode('verify', 'verify'),
      config: {
        mode: 'assert',
        source: 'reviewer',
        assertions: [{ label: '正文', path: ['text'], op: 'exists' }],
        rework: { target: 'reviewer', maxRounds: 1 },
      },
    },
  ]
  doc.meta = {
    writer: { type: 'agent', title: '写作' },
    reviewer: { type: 'agent', title: '审查' },
    verify: { type: 'verify', title: '验收' },
  }
  doc.layout.nodes = {
    writer: { x: 0, y: 0 },
    reviewer: { x: 200, y: 0 },
    verify: { x: 400, y: 0 },
  }
  doc.definition.edges = [
    { from: 'writer', to: 'reviewer' },
    { from: 'reviewer', to: 'verify' },
  ]
  s.load(validateDocument(doc))
  s.changeNodes(
    doc.definition.nodes.map((node) => ({ type: 'select' as const, id: node.id, selected: true })),
  )
  s.copy()
  s.paste()
  const copied = useEditorStore.getState().nodes.filter((node) => node.selected)
  const writer = copied.find((node) => node.data.meta.title === '写作')!
  const reviewer = copied.find((node) => node.data.meta.title === '审查')!
  expect(reviewer.data.definition.config).toMatchObject({
    prompt: '{{upstream.writer}} 原始文字',
    bindings: [{ nodeId: writer.id }],
  })
  expect(
    copied.find((node) => node.data.meta.title === '验收')?.data.definition.config,
  ).toMatchObject({ source: reviewer.id, rework: { target: reviewer.id } })
  expect(validateDocument(s.document()).definition.nodes).toHaveLength(6)
})
