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
import { Button } from '../ui/button.tsx'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
} from '../ui/dropdown-menu.tsx'

const options: StudioNodeType[] = ['agent', 'verify', 'read-webpage', 'approval', 'task', 'script']
function InsertEdge(props: EdgeProps<StudioEdge>) {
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
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  size="icon-xs"
                  variant="outline"
                  aria-label="在线路中插入节点"
                  title="插入节点"
                  className="rounded-full text-primary hover:border-primary"
                  onClick={(event) => event.stopPropagation()}
                >
                  <Plus size={15} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="center"
                className="min-w-40"
                onClick={(event) => event.stopPropagation()}
              >
                <DropdownMenuLabel>添加节点</DropdownMenuLabel>
                {options.map((type) => {
                  const Icon = icons[type]
                  return (
                    <DropdownMenuItem
                      key={type}
                      onSelect={() => useEditorStore.getState().insertOnEdge(props.id, type)}
                    >
                      <Icon size={14} /> {palette[type].label}
                    </DropdownMenuItem>
                  )
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  )
}
export const editorEdgeTypes: EdgeTypes = { insertable: InsertEdge, routed: InsertEdge }
