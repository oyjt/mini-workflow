import { useRef, useMemo } from 'react'
import { Controls, MiniMap, ReactFlowProvider, useReactFlow, SelectionMode } from '@xyflow/react'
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
        <Controls showInteractive={!readonly} />
        <MiniMap
          pannable
          zoomable
          nodeColor="var(--primary)"
          maskColor="color-mix(in srgb, var(--background) 75%, transparent)"
        />
      </Canvas>
    </div>
  )
}
export { ReactFlowProvider }
