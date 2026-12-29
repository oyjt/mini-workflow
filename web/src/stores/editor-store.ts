import { create } from 'zustand'
import { addEdge, NodeChangeset, EdgeChangeset, reconnectEdge } from '@xyflow/react'
import type { Connection, NodeChange, EdgeChange, Viewport, XYPosition } from '@xyflow/react'
import { defaultNode, palette, edgeHandle } from '../../../studio/document.ts'
import type { StudioNodeType, WorkflowDocument, NodeMeta } from '../../../studio/document.ts'
import type { NodeDefinition, EdgeDefinition, JsonValue } from '../../../src/types.ts'
import { fromFlow, toFlow, connectionError, connectionEdge, edgeId } from '../lib/adapter.ts'
import type { FlowData, StudioNode, StudioEdge } from '../lib/adapter.ts'
import { layoutNodes } from '../lib/layout.ts'
type State = FlowData & {
  id: string
  name: string
  version: number
  direction: 'LR' | 'TB'
  dirty: boolean
  error: string
  past: WorkflowDocument[]
  future: WorkflowDocument[]
  dragBefore?: WorkflowDocument
  saved: string
  clipboard?: { nodes: StudioNode[]; edges: StudioEdge[] }
  load: (doc: WorkflowDocument) => void
  markSaved: (doc: WorkflowDocument) => void
  document: () => WorkflowDocument
  rename: (name: string) => void
  setViewport: (viewport: Viewport, markDirty?: boolean) => void
  changeNodes: (changes: NodeChangeset<StudioNode> | NodeChange<StudioNode>[]) => void
  changeEdges: (changes: EdgeChangeset<StudioEdge> | EdgeChange<StudioEdge>[]) => void
  connect: (c: Connection) => void
  reconnect: (edge: StudioEdge, c: Connection) => void
  add: (type: StudioNodeType, pos: XYPosition) => void
  insertOnEdge: (edgeId: string, type: StudioNodeType) => void
  updateNode: (id: string, definition: NodeDefinition, meta: NodeMeta) => void
  updateEdge: (id: string, definition: EdgeDefinition) => void
  remove: (id: string) => void
  deleteSelection: () => void
  undo: () => void
  redo: () => void
  copy: () => void
  paste: () => void
  layout: (dir: 'LR' | 'TB', spacing?: { node: number; rank: number }) => void
  setError: (message: string) => void
}
const MAX = 50
function document(s: State) {
  return fromFlow(s.id, s.name, s.version, s, s.direction)
}
function fingerprint(doc: WorkflowDocument) {
  const { viewport: _, ...layout } = doc.layout
  const { version: __, ...rest } = doc
  return JSON.stringify({ ...rest, layout })
}
function entry(s: State, previous = document(s)) {
  return { past: [...s.past, previous].slice(-MAX), future: [], dirty: true }
}
function restore(s: State, doc: WorkflowDocument) {
  const flow = toFlow(doc)
  return {
    ...flow,
    viewport: s.viewport,
    name: doc.name,
    direction: doc.layout.direction ?? 'LR',
    dirty: fingerprint(doc) !== s.saved,
    error: '',
  }
}
function remapConfig(
  config: JsonValue | undefined,
  mapping: Map<string, string>,
): JsonValue | undefined {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return config
  const result = { ...config }
  if (typeof result.source === 'string' && mapping.has(result.source))
    result.source = mapping.get(result.source)!
  // 仅重映射当前声明式节点引用；提示词是用户原文，不是历史插值协议。
  if (Array.isArray(result.bindings))
    result.bindings = result.bindings.map((binding) =>
      binding &&
      typeof binding === 'object' &&
      !Array.isArray(binding) &&
      binding.source === 'upstream' &&
      typeof binding.nodeId === 'string' &&
      mapping.has(binding.nodeId)
        ? { ...binding, nodeId: mapping.get(binding.nodeId)! }
        : binding,
    )
  const rework = result.rework
  if (
    rework &&
    typeof rework === 'object' &&
    !Array.isArray(rework) &&
    typeof rework.target === 'string' &&
    mapping.has(rework.target)
  )
    result.rework = { ...rework, target: mapping.get(rework.target)! }
  return result
}
/** 选择、测量、缩放和运行事件不进入语义历史。 */
export const useEditorStore = create<State>((set, get) => ({
  id: 'draft',
  name: '未命名工作流',
  version: 0,
  direction: 'LR',
  dirty: false,
  error: '',
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  past: [],
  future: [],
  saved: '',
  load: (doc) =>
    set({
      ...toFlow(doc),
      id: doc.definition.id,
      name: doc.name,
      version: doc.version,
      direction: doc.layout.direction ?? 'LR',
      dirty: false,
      error: '',
      past: [],
      future: [],
      dragBefore: undefined,
      saved: fingerprint(doc),
    }),
  markSaved: (doc) =>
    set({
      ...toFlow(doc),
      version: doc.version,
      saved: fingerprint(doc),
      name: doc.name,
      dirty: false,
      error: '',
      dragBefore: undefined,
    }),
  document: () => document(get()),
  rename: (name) => {
    const s = get()
    if (name !== s.name) set({ ...entry(s), name })
  },
  setViewport: (viewport, markDirty = true) => {
    const s = get()
    if (JSON.stringify(viewport) !== JSON.stringify(s.viewport))
      set({ viewport, dirty: markDirty || s.dirty })
  },
  changeNodes: (changes) => {
    const s = get(),
      batch = Array.isArray(changes) ? new NodeChangeset(changes) : changes
    const nodes = batch.applyTo(s.nodes),
      removed = new Set(batch.getByType('remove').map((c) => c.id))
    const edges = s.edges.filter((e) => !removed.has(e.source) && !removed.has(e.target))
    const positions = batch.getByType('position')
    const structural = batch
      .toArray()
      .some((c) => c.type === 'remove' || c.type === 'add' || c.type === 'replace')
    if (structural) {
      set({ ...entry(s), nodes, edges, dragBefore: undefined })
      return
    }
    if (positions.some((c) => c.dragging === true)) {
      set({ nodes, dragBefore: s.dragBefore ?? document(s), dirty: true })
      return
    }
    if (positions.length) {
      const previous = s.dragBefore ?? document(s)
      const changed =
        JSON.stringify(previous.layout.nodes) !==
        JSON.stringify(Object.fromEntries(nodes.map((n) => [n.id, n.position])))
      set({ nodes, dragBefore: undefined, ...(changed ? entry(s, previous) : {}) })
      return
    }
    set({ nodes })
  },
  changeEdges: (changes) => {
    const s = get(),
      batch = Array.isArray(changes) ? new EdgeChangeset(changes) : changes
    if (batch.isEmpty()) return
    const edges = batch.applyTo(s.edges)
    const structural =
      batch.toArray().some((c) => c.type !== 'select') &&
      JSON.stringify(edges.map((e) => e.data?.definition)) !==
        JSON.stringify(s.edges.map((e) => e.data?.definition))
    set({ edges, ...(structural ? entry(s) : {}) })
  },
  connect: (c) => {
    const s = get(),
      error = connectionError(c, s.nodes, s.edges)
    if (error) return set({ error })
    set({ ...entry(s), edges: addEdge(connectionEdge(c), s.edges), error: '' })
  },
  reconnect: (edge, c) => {
    const s = get(),
      error = connectionError(c, s.nodes, s.edges, edge.id)
    if (error) return set({ error })
    const next = connectionEdge(c)
    if (
      edge.source === c.source &&
      edge.sourceHandle === c.sourceHandle &&
      edge.data?.definition.when
    )
      next.data = { definition: { ...next.data!.definition, when: edge.data.definition.when } }
    set({
      ...entry(s),
      edges: reconnectEdge(edge, c, s.edges, { shouldReplaceId: false }).map((e) =>
        e.id === edge.id ? next : e,
      ),
      error: '',
    })
  },
  add: (type, position) => {
    const id = 'n' + crypto.randomUUID().replaceAll('-', ''),
      s = get()
    set({
      ...entry(s),
      nodes: [
        ...s.nodes.map((n) => ({ ...n, selected: false })),
        {
          id,
          type: 'workflow',
          selected: true,
          position,
          data: {
            definition: defaultNode(type, id),
            meta: { type, title: palette[type].label },
            direction: s.direction,
          },
        },
      ],
      edges: s.edges.map((e) => ({ ...e, selected: false })),
    })
  },
  /** Coze 式在连线上插入节点；保持原条件，并合并为一次历史操作。 */
  insertOnEdge: (selectedEdge, type) => {
    const s = get()
    const edge = s.edges.find((e) => e.id === selectedEdge)
    if (!edge || ['start', 'end', 'condition'].includes(type)) return
    const a = s.nodes.find((n) => n.id === edge.source)
    const b = s.nodes.find((n) => n.id === edge.target)
    if (!a || !b) return
    const config = b.data.definition.config
    if (
      (b.data.meta.type === 'condition' || b.data.meta.type === 'verify') &&
      config &&
      typeof config === 'object' &&
      !Array.isArray(config) &&
      config.source === a.id
    )
      return set({ error: '该节点读取原上游，请先调整来源再插入节点' })
    const id = 'n' + crypto.randomUUID().replaceAll('-', '')
    const inserted: StudioNode = {
      id,
      type: 'workflow',
      selected: true,
      position: { x: (a.position.x + b.position.x) / 2, y: (a.position.y + b.position.y) / 2 },
      data: {
        definition: defaultNode(type, id),
        meta: { type, title: palette[type].label },
        direction: s.direction,
      },
    }
    const first = connectionEdge({
      source: a.id,
      target: id,
      sourceHandle: edge.sourceHandle ?? 'out',
      targetHandle: 'in',
    })
    if (edge.data?.definition.when) {
      first.data = { definition: { from: a.id, to: id, when: edge.data.definition.when } }
      first.label = edge.label
    }
    const second = connectionEdge({
      source: id,
      target: b.id,
      sourceHandle: 'out',
      targetHandle: edge.targetHandle ?? 'in',
    })
    const edges = s.edges
      .filter((e) => e.id !== selectedEdge)
      .map<StudioEdge>((e) => ({ ...e, selected: false }))
      .concat(first, second)
    const nodes = layoutNodes(
      s.nodes.map<StudioNode>((n) => ({ ...n, selected: false })).concat(inserted),
      edges,
      s.direction,
    )
    set({ ...entry(s), nodes, edges, error: '' })
  },
  updateNode: (id, definition, meta) => {
    const s = get()
    set({
      ...entry(s),
      nodes: s.nodes.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, definition, meta } } : n,
      ),
    })
  },
  updateEdge: (id, definition) => {
    const s = get()
    const type = s.nodes.find((n) => n.id === definition.from)?.data.meta.type ?? 'task'
    const handle = edgeHandle(definition, type)
    set({
      ...entry(s),
      edges: s.edges.map((e) =>
        e.id === id
          ? {
              ...e,
              data: { definition },
              sourceHandle: handle,
              label: handle === 'out' ? definition.when?.op : handle,
            }
          : e,
      ),
    })
  },
  remove: (id) => {
    const s = get()
    set({
      ...entry(s),
      nodes: s.nodes.filter((n) => n.id !== id),
      edges: s.edges.filter((e) => e.id !== id && e.source !== id && e.target !== id),
    })
  },
  deleteSelection: () => {
    const s = get(),
      ids = new Set(s.nodes.filter((n) => n.selected).map((n) => n.id))
    if (ids.size || s.edges.some((e) => e.selected))
      set({
        ...entry(s),
        nodes: s.nodes.filter((n) => !ids.has(n.id)),
        edges: s.edges.filter((e) => !e.selected && !ids.has(e.source) && !ids.has(e.target)),
      })
  },
  undo: () => {
    const s = get(),
      prev = s.past.at(-1)
    if (!prev) return
    set({
      ...restore(s, prev),
      past: s.past.slice(0, -1),
      future: [document(s), ...s.future].slice(0, MAX),
      dragBefore: undefined,
    })
  },
  redo: () => {
    const s = get(),
      next = s.future[0]
    if (!next) return
    set({
      ...restore(s, next),
      past: [...s.past, document(s)].slice(-MAX),
      future: s.future.slice(1),
      dragBefore: undefined,
    })
  },
  copy: () => {
    const s = get(),
      nodes = s.nodes.filter((n) => n.selected),
      ids = new Set(nodes.map((n) => n.id))
    if (nodes.length)
      set({
        clipboard: structuredClone({
          nodes,
          edges: s.edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
        }),
      })
  },
  paste: () => {
    const s = get(),
      clip = s.clipboard
    if (!clip?.nodes.length) return
    const map = new Map(
      clip.nodes.map((n) => [n.id, 'n' + crypto.randomUUID().replaceAll('-', '')]),
    )
    const nodes = clip.nodes.map((n) => {
      const id = map.get(n.id)!
      return {
        ...n,
        id,
        selected: true,
        position: { x: n.position.x + 40, y: n.position.y + 40 },
        data: {
          ...n.data,
          definition: {
            ...n.data.definition,
            id,
            config: remapConfig(n.data.definition.config, map),
          },
        },
      }
    })
    const edges = clip.edges.map((e) => {
      const source = map.get(e.source)!,
        target = map.get(e.target)!
      return {
        ...e,
        id: edgeId(source, target),
        source,
        target,
        selected: false,
        data: { definition: { ...e.data?.definition, from: source, to: target } },
      }
    })
    set({
      ...entry(s),
      nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), ...nodes],
      edges: [...s.edges.map((e) => ({ ...e, selected: false })), ...edges],
      clipboard: { nodes, edges },
    })
  },
  layout: (direction, spacing) => {
    const s = get()
    set({ ...entry(s), direction, nodes: layoutNodes(s.nodes, s.edges, direction, spacing) })
  },
  setError: (error) => set({ error }),
}))
