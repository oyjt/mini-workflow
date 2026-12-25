import { memo } from 'react'
import { Handle, Position } from '@xyflow/react'
import type { NodeProps, NodeTypes } from '@xyflow/react'
import {
  Play,
  Flag,
  ListTodo,
  Code2,
  Bot,
  Globe,
  FlaskConical,
  GitFork,
  ShieldCheck,
  ListChecks,
  Circle,
  CheckCircle2,
  XCircle,
  Clock,
  LoaderCircle,
  MinusCircle,
} from 'lucide-react'
import { palette } from '../../../studio/document.ts'
import type { NodeStatus } from '../../../src/types.ts'
import type { StudioNode } from '../lib/adapter.ts'
export const icons = {
  start: Play,
  end: Flag,
  task: ListTodo,
  script: Code2,
  agent: Bot,
  verify: ListChecks,
  'demo-agent': FlaskConical,
  'read-webpage': Globe,
  condition: GitFork,
  approval: ShieldCheck,
}
export const statusInfo: Record<
  NodeStatus,
  { label: string; className: string; icon: typeof Circle }
> = {
  pending: { label: '待调度', className: 'text-muted-foreground', icon: Circle },
  ready: { label: '就绪', className: 'text-blue-500', icon: Clock },
  running: { label: '运行中', className: 'text-blue-500', icon: LoaderCircle },
  succeeded: { label: '成功', className: 'text-emerald-600', icon: CheckCircle2 },
  failed: { label: '失败', className: 'text-red-500', icon: XCircle },
  skipped: { label: '已跳过', className: 'text-muted-foreground', icon: MinusCircle },
  waiting_approval: { label: '待审批', className: 'text-amber-600', icon: ShieldCheck },
  retry_wait: { label: '等待重试', className: 'text-orange-500', icon: Clock },
  uncertain: { label: '需核实', className: 'text-orange-600', icon: ShieldCheck },
  cancelled: { label: '已取消', className: 'text-muted-foreground', icon: MinusCircle },
}
const portStyle = {
  width: 12,
  height: 12,
  border: '2px solid var(--card)',
  background: 'var(--primary)',
}
const WorkflowNode = memo(function WorkflowNode({ data, selected }: NodeProps<StudioNode>) {
  const { meta, direction, status } = data
  const Icon = icons[meta.type],
    s = status ? statusInfo[status] : undefined,
    StatusIcon = s?.icon
  const src = direction === 'TB' ? Position.Bottom : Position.Right
  const tgt = direction === 'TB' ? Position.Top : Position.Left
  return (
    <div
      className={
        'relative w-54 rounded-xl border bg-card shadow-sm transition-shadow ' +
        (selected ? 'ring-2 ring-primary shadow-md' : '')
      }
      aria-label={meta.title}
    >
      {meta.type !== 'start' && <Handle id="in" type="target" position={tgt} style={portStyle} />}
      <div className="flex items-center gap-3 px-3.5 py-3">
        <span
          className={
            'grid size-9 shrink-0 place-items-center rounded-lg ' +
            (meta.type === 'agent'
              ? 'bg-violet-500/15 text-violet-600'
              : meta.type === 'approval'
                ? 'bg-amber-500/15 text-amber-600'
                : meta.type === 'condition'
                  ? 'bg-cyan-500/15 text-cyan-600'
                  : 'bg-primary/10 text-primary')
          }
        >
          <Icon size={18} />
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{meta.title}</div>
          <div className="text-[11px] text-muted-foreground">{palette[meta.type].label}</div>
        </div>
      </div>
      <div className="flex items-center justify-between border-t px-3.5 py-2 text-[11px] text-muted-foreground">
        <span className="truncate">
          {meta.type === 'approval' ? '需要人工决定' : data.definition.executor}
        </span>
        {s && StatusIcon ? (
          <span className={'flex items-center gap-1 ' + s.className}>
            <StatusIcon size={12} className={status === 'running' ? 'animate-spin' : ''} />
            {s.label}
          </span>
        ) : (
          <span>DAG</span>
        )}
      </div>
      {meta.type === 'condition' ? (
        <>
          <Handle
            id="true"
            type="source"
            position={src}
            style={{
              ...portStyle,
              ...(direction === 'TB' ? { left: '30%' } : { top: '31%' }),
              background: '#10b981',
            }}
          />
          <Handle
            id="false"
            type="source"
            position={src}
            style={{
              ...portStyle,
              ...(direction === 'TB' ? { left: '70%' } : { top: '74%' }),
              background: '#f97316',
            }}
          />
          <span
            className={
              'pointer-events-none absolute flex gap-1 text-[10px] ' +
              (direction === 'TB'
                ? 'bottom-[-20px] left-11 right-11 justify-between'
                : 'right-[-33px] top-4 h-12 flex-col justify-between')
            }
          >
            <span className="text-emerald-600">true</span>
            <span className="text-orange-600">false</span>
          </span>
        </>
      ) : (
        meta.type !== 'end' && <Handle id="out" type="source" position={src} style={portStyle} />
      )}
    </div>
  )
})
export const nodeTypes: NodeTypes = { workflow: WorkflowNode }
