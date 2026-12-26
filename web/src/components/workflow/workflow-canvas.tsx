import { useRef, useMemo } from 'react'
import {
  MarkerType,
  MiniMap,
  Panel,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  SelectionMode,
} from '@xyflow/react'
import { Maximize, Minus, Plus } from 'lucide-react'
import type { Connection } from '@xyflow/react'
import { Canvas } from '../ai-elements/canvas.tsx'
import { editorEdgeTypes } from './insert-edge.tsx'
import { nodeTypes } from '../../nodes/registry.tsx'
import { useEditorStore } from '../../stores/editor-store.ts'
import { connectionError } from '../../lib/adapter.ts'
import type { FlowData, StudioEdge, StudioNode } from '../../lib/adapter.ts'
import { nodeTypeSchema } from '../../../../studio/document.ts'

export function WorkflowCanvas({
  readonly = false,
  flow,
  onSelect,
}: {
  readonly?: boolean
  flow?: FlowData
  onSelect?: (id: string) => void
}) {
  const nodes = useEditorStore((s) => s.nodes),
    edges = useEditorStore((s) => s.edges),
    viewport = useEditorStore((s) => s.viewport)
  const changeNodes = useEditorStore((s) => s.changeNodes),
    changeEdges = useEditorStore((s) => s.changeEdges),
    connect = useEditorStore((s) => s.connect),
    reconnect = useEditorStore((s) => s.reconnect),
    setViewport = useEditorStore((s) => s.setViewport)
  const editingEdges = useMemo(
    () => edges.map((edge) => ({ ...edge, type: 'insertable' })),
    [edges],
  )
  const reconnecting = useRef<string | undefined>(undefined)
  const instance = useReactFlow<StudioNode, StudioEdge>()
  const zoom = useViewport().zoom
  return (
    <div
      className="h-full min-h-0 w-full"
      onDragOver={(e) => {
        if (!readonly) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
        }
      }}
      onDrop={(e) => {
        if (readonly) return
        e.preventDefault()
        const type = nodeTypeSchema.safeParse(e.dataTransfer.getData('application/workflow-node'))
        if (type.success && type.data !== 'demo-agent')
          useEditorStore
            .getState()
            .add(type.data, instance.screenToFlowPosition({ x: e.clientX, y: e.clientY }))
      }}
    >
      <Canvas<StudioNode, StudioEdge>
        nodes={flow?.nodes ?? nodes}
        edges={readonly ? (flow?.edges ?? edges) : editingEdges}
        edgeTypes={editorEdgeTypes}
        nodeTypes={nodeTypes}
        defaultEdgeOptions={{ markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 } }}
        {...(readonly
          ? { defaultViewport: flow?.viewport ?? viewport }
          : {
              viewport,
              onViewportChange: setViewport,
              onNodesChange: changeNodes,
              onEdgesChange: changeEdges,
              onConnect: connect,
              onReconnect: reconnect,
              onReconnectStart: (_event, edge) => {
                reconnecting.current = edge.id
              },
              onReconnectEnd: () => {
                reconnecting.current = undefined
              },
              isValidConnection: (c) => {
                const s = useEditorStore.getState()
                return !connectionError(c as Connection, s.nodes, s.edges, reconnecting.current)
              },
            })}
        onNodeClick={(_, n) => onSelect?.(n.id)}
        panOnDrag={true}
        selectionOnDrag={false}
        nodesDraggable={!readonly}
        nodesConnectable={!readonly}
        edgesReconnectable={!readonly}
        elementsSelectable
        deleteKeyCode={null}
        fitView={readonly}
        minZoom={0.1}
        maxZoom={2.5}
        selectionMode={SelectionMode.Partial}
        proOptions={{ hideAttribution: true }}
      >
        <Panel position="bottom-left">
          <div className="flex items-center gap-1 rounded-lg border bg-card p-1 text-xs shadow-sm">
            <button
              type="button"
              title="适应画布"
              aria-label="适应画布"
              className="rounded p-1.5 hover:bg-muted"
              onClick={() => void instance.fitView({ padding: 0.15, duration: 200 })}
            >
              <Maximize size={15} />
            </button>
            <button
              type="button"
              aria-label="缩小画布"
              className="rounded p-1.5 hover:bg-muted"
              onClick={() => void instance.zoomOut({ duration: 150 })}
            >
              <Minus size={15} />
            </button>
            <span className="min-w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              aria-label="放大画布"
              className="rounded p-1.5 hover:bg-muted"
              onClick={() => void instance.zoomIn({ duration: 150 })}
            >
              <Plus size={15} />
            </button>
          </div>
        </Panel>
        {(flow?.nodes ?? nodes).length > 10 && (
          <MiniMap
            pannable
            zoomable
            nodeColor="var(--primary)"
            maskColor="color-mix(in srgb, var(--background) 75%, transparent)"
          />
        )}
      </Canvas>
    </div>
  )
}
export { ReactFlowProvider }
