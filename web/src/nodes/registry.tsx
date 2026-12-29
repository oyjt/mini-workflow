import { memo } from 'react'
import { Handle, Position } from '@xyflow/react'
import type { NodeProps, NodeTypes } from '@xyflow/react'
import {
  Play,
  Square,
  ListTodo,
  Code2,
  Sparkles,
  Globe,
  FlaskConical,
  GitFork,
  ShieldCheck,
  Shield,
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
  end: Square,
  task: ListTodo,
  script: Code2,
  agent: Sparkles,
  verify: Shield,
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
  ready: { label: '就绪', className: 'text-blue-700 dark:text-blue-300', icon: Clock },
  running: { label: '运行中', className: 'text-blue-700 dark:text-blue-300', icon: LoaderCircle },
  succeeded: {
    label: '成功',
    className: 'text-emerald-700 dark:text-emerald-400',
    icon: CheckCircle2,
  },
  failed: { label: '失败', className: 'text-destructive', icon: XCircle },
  skipped: { label: '已跳过', className: 'text-muted-foreground', icon: MinusCircle },
  waiting_approval: {
    label: '待审批',
    className: 'text-amber-700 dark:text-amber-400',
    icon: ShieldCheck,
  },
  retry_wait: { label: '等待重试', className: 'text-orange-700 dark:text-orange-400', icon: Clock },
  uncertain: {
    label: '需核实',
    className: 'text-orange-700 dark:text-orange-400',
    icon: ShieldCheck,
  },
  cancelled: { label: '已取消', className: 'text-muted-foreground', icon: MinusCircle },
}
const portStyle = {
  width: 10,
  height: 10,
  border: '2px solid var(--card)',
  background: 'var(--muted-foreground)',
}
const nodeAccent = {
  start: 'border-emerald-500/70 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400',
  end: 'border-input bg-card text-muted-foreground',
  task: 'border-input bg-card text-muted-foreground',
  script: 'border-input bg-card text-muted-foreground',
  agent: 'border-input bg-card text-primary',
  verify: 'border-input bg-card text-emerald-700 dark:text-emerald-400',
  'demo-agent': 'border-input bg-card text-muted-foreground',
  'read-webpage': 'border-blue-500/70 bg-blue-500/5 text-blue-700 dark:text-blue-300',
  condition: 'border-cyan-500/70 bg-cyan-500/5 text-cyan-700 dark:text-cyan-300',
  approval: 'border-amber-500/70 bg-amber-500/5 text-amber-700 dark:text-amber-400',
}
const WorkflowNode = memo(function WorkflowNode({ data, selected }: NodeProps<StudioNode>) {
  const { meta, direction, status } = data
  const Icon = icons[meta.type],
    s = status ? statusInfo[status] : undefined,
    StatusIcon = s?.icon
  const src = direction === 'TB' ? Position.Bottom : Position.Right
  const tgt = direction === 'TB' ? Position.Top : Position.Left
  return (
    <div className="relative w-54" aria-label={meta.title}>
      {meta.type !== 'start' && <Handle id="in" type="target" position={tgt} style={portStyle} />}
      <div
        className={
          'mx-auto flex items-center gap-2.5 border px-3 py-2.5 shadow-sm transition-shadow ' +
          (meta.type === 'start' || meta.type === 'end'
            ? 'w-36 justify-center rounded-full '
            : 'w-full rounded-lg ') +
          nodeAccent[meta.type] +
          (selected ? ' ring-2 ring-ring/70 shadow-md' : '')
        }
      >
        <Icon size={19} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-foreground">{meta.title}</div>
          {!['start', 'end'].includes(meta.type) && (
            <div className="truncate text-[11px] text-muted-foreground">
              {palette[meta.type].description}
            </div>
          )}
        </div>
        {s && StatusIcon && (
          <span
            title={s.label}
            className={'flex shrink-0 items-center gap-1 text-[11px] ' + s.className}
          >
            <StatusIcon size={14} className={status === 'running' ? 'animate-spin' : ''} />
            <span className="sr-only">{s.label}</span>
          </span>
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
            <span className="text-emerald-700 dark:text-emerald-400">true</span>
            <span className="text-orange-700 dark:text-orange-400">false</span>
          </span>
        </>
      ) : (
        meta.type !== 'end' && <Handle id="out" type="source" position={src} style={portStyle} />
      )}
    </div>
  )
})
export const nodeTypes: NodeTypes = { workflow: WorkflowNode }
