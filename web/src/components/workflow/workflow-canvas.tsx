import { useRef, useMemo, useEffect, useState } from 'react'
import {
  MarkerType,
  MiniMap,
  Panel,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  useNodesInitialized,
  getNodesBounds,
  getViewportForBounds,
  SelectionMode,
} from '@xyflow/react'
import { Maximize, Minus, Plus, GitBranch } from 'lucide-react'
import type { Connection } from '@xyflow/react'
import { Canvas } from '../ai-elements/canvas.tsx'
import { editorEdgeTypes } from './insert-edge.tsx'
import { nodeTypes } from '../../nodes/registry.tsx'
import { useEditorStore } from '../../stores/editor-store.ts'
import { connectionError } from '../../lib/adapter.ts'
import type { FlowData, StudioEdge, StudioNode } from '../../lib/adapter.ts'
import { redundantDisplayEdges } from '../../../../studio/display-edges.ts'
import { layoutNodes } from '../../lib/layout.ts'
import { nodeTypeSchema } from '../../../../studio/document.ts'

const mobileFitPadding = { top: 60, bottom: 55, left: 16, right: 16 }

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
  const [showAll, setShowAll] = useState(false)
  const [previewSelection, setPreviewSelection] = useState('')
  const [organized, setOrganized] = useState(false)
  const actualNodes = flow?.nodes ?? nodes
  const actualEdges = flow?.edges ?? edges
  const direction = actualNodes[0]?.data.direction ?? 'TB'
  const redundant = useMemo(
    () =>
      redundantDisplayEdges(
        actualNodes.map((n) => n.data.definition),
        actualEdges.map((e) => e.data?.definition ?? { from: e.source, to: e.target }),
      ),
    [actualNodes, actualEdges],
  )
  const displayNodes = useMemo(
    () => (readonly && organized ? layoutNodes(actualNodes, actualEdges, direction) : actualNodes),
    [readonly, organized, actualNodes, actualEdges, direction],
  )
  const selection = useMemo(
    () =>
      new Set([
        ...displayNodes.filter((n) => n.selected).map((n) => n.id),
        ...(readonly && !onSelect && previewSelection ? [previewSelection] : []),
      ]),
    [displayNodes, readonly, onSelect, previewSelection],
  )
  const displayEdges = useMemo(() => {
    // 全部边一直留在 store 和冻结快照。仅派生当前画布可见边，避免保存/删除误处理。
    const side =
      direction === 'TB'
        ? Math.max(
            0,
            ...displayNodes.map((n) => n.position.x + (n.measured?.width ?? n.width ?? 216)),
          )
        : Math.max(
            0,
            ...displayNodes.map((n) => n.position.y + (n.measured?.height ?? n.height ?? 66)),
          )
    let ordinal = 0
    return actualEdges.flatMap((e) => {
      if (!redundant.has(e.id)) return [{ ...e, type: readonly ? e.type : 'insertable' }]
      const lane = side + 32 + ordinal++ * 18
      // 失败/跳过路由仍显示其真实状态，不把异常掩盖成主流程成功。
      if (
        !showAll &&
        !e.selected &&
        !selection.has(e.source) &&
        !selection.has(e.target) &&
        !['failure', 'skip'].includes(e.data?.route ?? '')
      )
        return []
      return [
        {
          ...e,
          type: readonly ? 'routed' : 'insertable',
          data: { ...e.data!, displayLane: { direction, coordinate: lane } },
          style: { ...e.style, strokeDasharray: e.style?.strokeDasharray ?? '5 4' },
        },
      ]
    })
  }, [actualEdges, displayNodes, direction, redundant, showAll, selection, readonly])
  const hidden = actualEdges.length - displayEdges.length
  // React Flow 13 的数字 padding 是像素，不是旧版比例。小屏预留上下工具条。
  const fitPadding = window.innerWidth < 768 ? mobileFitPadding : ('8%' as const)
  const reconnecting = useRef<string | undefined>(undefined)
  const instance = useReactFlow<StudioNode, StudioEdge>()
  const zoom = useViewport().zoom
  const editingId = useEditorStore((s) => s.id)
  const initialized = useNodesInitialized()
  const container = useRef<HTMLDivElement>(null)
  const initialFitId = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (readonly || !initialized || initialFitId.current === editingId) return
    const state = useEditorStore.getState()
    const view = state.viewport
    const defaultView =
      (view.x === 0 && view.y === 0 && view.zoom === 1) ||
      (view.x === 30 && view.y === 20 && view.zoom === 0.8)
    const bounds = container.current?.getBoundingClientRect()
    if (!bounds?.width || !bounds.height) return
    initialFitId.current = editingId
    // 仅居中新建工作流/模板的默认视口；手动保存的视口和节点坐标保持不变。
    if (defaultView && state.nodes.length) {
      const measured = instance.getNodes()
      state.setViewport(
        getViewportForBounds(
          getNodesBounds(measured),
          bounds.width,
          bounds.height,
          0.1,
          1.1,
          fitPadding,
        ),
        false,
      )
    }
  }, [readonly, initialized, editingId, instance, fitPadding])
  return (
    <div
      ref={container}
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
        nodes={displayNodes}
        edges={displayEdges}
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
        onNodeClick={(_, n) => {
          if (readonly && !onSelect) setPreviewSelection(n.id)
          onSelect?.(n.id)
        }}
        onPaneClick={() => {
          if (readonly && !onSelect) setPreviewSelection('')
        }}
        panOnDrag={true}
        selectionOnDrag={false}
        nodesDraggable={!readonly}
        nodesConnectable={!readonly}
        edgesReconnectable={!readonly}
        elementsSelectable
        deleteKeyCode={null}
        fitView={readonly}
        fitViewOptions={{ padding: fitPadding }}
        minZoom={0.1}
        maxZoom={2.5}
        selectionMode={SelectionMode.Partial}
        proOptions={{ hideAttribution: true }}
      >
        {redundant.size > 0 && (
          <Panel position="top-left">
            <div className="flex flex-wrap items-center gap-1 rounded-lg border bg-card p-1.5 text-xs shadow-sm max-w-[min(95vw,360px)]">
              <GitBranch size={14} className="text-muted-foreground" />
              <span
                className="px-1 text-muted-foreground"
                aria-live="polite"
                title="折叠跨层直连，仅改变画布展示；执行及数据依赖完整保留。侧边虚线代表跨层依赖，颜色保留实际状态。"
              >
                {hidden > 0 ? `已折叠 ${hidden} 条依赖` : '全部依赖可见'}
              </span>
              <button
                type="button"
                className="rounded px-2 py-1 hover:bg-muted"
                aria-pressed={showAll}
                onClick={() => setShowAll(!showAll)}
              >
                {showAll ? '仅主流程' : '显示全部连线'}
              </button>
              {readonly && onSelect && (
                <button
                  type="button"
                  className="rounded px-2 py-1 hover:bg-muted"
                  aria-pressed={organized}
                  onClick={() => {
                    setOrganized(!organized)
                    requestAnimationFrame(
                      () => void instance.fitView({ padding: fitPadding, duration: 200 }),
                    )
                  }}
                >
                  {organized ? '原始布局' : '整理视图'}
                </button>
              )}
            </div>
          </Panel>
        )}
        <Panel position="bottom-left">
          <div className="flex items-center gap-1 rounded-lg border bg-card p-1 text-xs shadow-sm">
            <button
              type="button"
              title="适应画布"
              aria-label="适应画布"
              className="rounded p-1.5 hover:bg-muted"
              onClick={() => void instance.fitView({ padding: fitPadding, duration: 200 })}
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
