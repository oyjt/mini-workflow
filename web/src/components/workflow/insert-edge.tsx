import { useState } from 'react'
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type EdgeProps,
  type EdgeTypes,
} from '@xyflow/react'
import { Plus } from 'lucide-react'
import type { StudioEdge } from '../../lib/adapter.ts'
import { useEditorStore } from '../../stores/editor-store.ts'
import { palette, type StudioNodeType } from '../../../../studio/document.ts'
import { icons } from '../../nodes/registry.tsx'

const options: StudioNodeType[] = ['agent', 'verify', 'read-webpage', 'approval', 'task', 'script']
function InsertEdge(props: EdgeProps<StudioEdge>) {
  const [open, setOpen] = useState(false)
  const lane = props.data?.displayLane
  const readOnly = props.type === 'routed'
  const [path, x, y] = lane
    ? lane.direction === 'TB'
      ? [
          `M ${props.sourceX},${props.sourceY} V ${props.sourceY + 13} H ${lane.coordinate} V ${props.targetY - 13} H ${props.targetX} V ${props.targetY}`,
          lane.coordinate,
          (props.sourceY + props.targetY) / 2,
        ]
      : [
          `M ${props.sourceX},${props.sourceY} H ${props.sourceX + 13} V ${lane.coordinate} H ${props.targetX - 13} V ${props.targetY} H ${props.targetX}`,
          (props.sourceX + props.targetX) / 2,
          lane.coordinate,
        ]
    : getSmoothStepPath(props)
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        style={props.style}
        markerEnd={props.markerEnd}
        interactionWidth={20}
      />
      <EdgeLabelRenderer>
        <div
          className={
            'nodrag nopan absolute flex items-center gap-1 ' +
            (props.selected && !readOnly ? 'pointer-events-auto' : 'pointer-events-none')
          }
          style={{ transform: 'translate(-50%, -50%) translate(' + x + 'px,' + y + 'px)' }}
        >
          {props.label && (
            <span className="rounded-md border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {props.label}
            </span>
          )}
          {props.selected && !readOnly && (
            <div className="relative">
              <button
                type="button"
                aria-label="在线路中插入节点"
                title="插入节点"
                className="grid size-6 place-items-center rounded-full border bg-card text-primary shadow-sm hover:border-primary"
                onClick={(e) => {
                  e.stopPropagation()
                  setOpen(!open)
                }}
              >
                <Plus size={15} />
              </button>
              {open && (
                <div className="absolute left-1/2 top-8 z-50 w-40 -translate-x-1/2 rounded-lg border bg-card p-1 shadow-md">
                  <div className="px-2 py-1 text-[10px] text-muted-foreground">添加节点</div>
                  {options.map((type) => {
                    const Icon = icons[type]
                    return (
                      <button
                        key={type}
                        type="button"
                        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted"
                        onClick={(e) => {
                          e.stopPropagation()
                          useEditorStore.getState().insertOnEdge(props.id, type)
                          setOpen(false)
                        }}
                      >
                        <Icon size={14} />
                        {palette[type].label}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  )
}
export const editorEdgeTypes: EdgeTypes = { insertable: InsertEdge, routed: InsertEdge }
