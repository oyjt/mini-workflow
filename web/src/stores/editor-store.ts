import { create } from 'zustand'
import { addEdge, NodeChangeset, EdgeChangeset } from '@xyflow/react'
import type { Connection, NodeChange, EdgeChange, Viewport, XYPosition } from '@xyflow/react'
import { defaultNode, palette } from '../../../studio/document.ts'
import type { StudioNodeType, WorkflowDocument, NodeMeta } from '../../../studio/document.ts'
import type { NodeDefinition, EdgeDefinition } from '../../../src/types.ts'
import { fromFlow, toFlow, connectionError, connectionEdge } from '../lib/adapter.ts'
import type { FlowData, StudioNode, StudioEdge } from '../lib/adapter.ts'
type State = FlowData & {
  id: string
  name: string
  version: number
  direction: 'LR' | 'TB'
  dirty: boolean
  error: string
  load: (doc: WorkflowDocument) => void
  document: () => WorkflowDocument
  rename: (name: string) => void
  setViewport: (viewport: Viewport) => void
  changeNodes: (changes: NodeChangeset<StudioNode> | NodeChange<StudioNode>[]) => void
  changeEdges: (changes: EdgeChangeset<StudioEdge> | EdgeChange<StudioEdge>[]) => void
  connect: (c: Connection) => void
  reconnect: (edge: StudioEdge, c: Connection) => void
  add: (type: StudioNodeType, pos: XYPosition) => void
  updateNode: (id: string, definition: NodeDefinition, meta: NodeMeta) => void
  updateEdge: (id: string, definition: EdgeDefinition) => void
  remove: (id: string) => void
  setError: (message: string) => void
}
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
  load: (doc) =>
    set({
      ...toFlow(doc),
      id: doc.definition.id,
      name: doc.name,
      version: doc.version,
      direction: doc.layout.direction ?? 'LR',
      dirty: false,
      error: '',
    }),
  document: () => {
    const s = get()
    return fromFlow(s.id, s.name, s.version, s, s.direction)
  },
  rename: (name) => set({ name, dirty: true }),
  setViewport: (viewport) => set({ viewport, dirty: true }),
  changeNodes: (changes) => {
    const batch = Array.isArray(changes) ? new NodeChangeset(changes) : changes
    const nodes = batch.applyTo(get().nodes)
    const removed = new Set(batch.getByType('remove').map((c) => c.id))
    set({
      nodes,
      edges: get().edges.filter((e) => !removed.has(e.source) && !removed.has(e.target)),
      ...(batch
        .toArray()
        .some(
          (c) =>
            c.type === 'remove' ||
            c.type === 'position' ||
            c.type === 'add' ||
            c.type === 'replace',
        )
        ? { dirty: true }
        : {}),
    })
  },
  changeEdges: (changes) => {
    const batch = Array.isArray(changes) ? new EdgeChangeset(changes) : changes
    set({
      edges: batch.applyTo(get().edges),
      ...(batch.toArray().some((c) => c.type !== 'select') ? { dirty: true } : {}),
    })
  },
  connect: (c) => {
    const s = get()
    const error = connectionError(c, s.nodes, s.edges)
    if (error) return set({ error })
    set({ edges: addEdge(connectionEdge(c), s.edges), dirty: true, error: '' })
  },
  reconnect: (edge, c) => {
    const s = get()
    const error = connectionError(c, s.nodes, s.edges, edge.id)
    if (error) return set({ error })
    const next = connectionEdge(c)
    if (
      edge.source === c.source &&
      edge.sourceHandle === c.sourceHandle &&
      edge.data?.definition.when
    )
      next.data = { definition: { ...next.data!.definition, when: edge.data.definition.when } }
    set({ edges: s.edges.map((e) => (e.id === edge.id ? next : e)), dirty: true, error: '' })
  },
  add: (type, position) => {
    const id = 'n' + crypto.randomUUID().replaceAll('-', '')
    const s = get()
    set({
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
      dirty: true,
    })
  },
  updateNode: (id, definition, meta) =>
    set({
      nodes: get().nodes.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, definition, meta } } : n,
      ),
      dirty: true,
    }),
  updateEdge: (id, definition) =>
    set({
      edges: get().edges.map((e) =>
        e.id === id ? { ...e, data: { definition }, label: definition.when?.op } : e,
      ),
      dirty: true,
    }),
  remove: (id) =>
    set({
      nodes: get().nodes.filter((n) => n.id !== id),
      edges: get().edges.filter((e) => e.id !== id && e.source !== id && e.target !== id),
      dirty: true,
    }),
  setError: (error) => set({ error }),
}))
