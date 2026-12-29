import { Check, CircleAlert, Clock, LoaderCircle, X } from 'lucide-react'
import type { WorkflowRun } from '../../../../src/types.ts'
import { Badge } from '../ui/badge.tsx'
import { runLabels } from '../../lib/run-view.ts'

export function RunStatusLabel({ status }: { status: WorkflowRun['status'] }) {
  const Icon =
    status === 'succeeded'
      ? Check
      : status === 'failed' || status === 'cancelled'
        ? X
        : status === 'running'
          ? LoaderCircle
          : status === 'uncertain'
            ? CircleAlert
            : Clock
  const color =
    status === 'succeeded'
      ? 'text-emerald-700 dark:text-emerald-400'
      : status === 'failed'
        ? 'text-destructive'
        : status === 'uncertain' || status === 'waiting_approval'
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-muted-foreground'
  return (
    <Badge
      variant="outline"
      className={
        'gap-1 border-transparent whitespace-nowrap px-1.5 py-0.5 text-xs font-medium ' + color
      }
    >
      <Icon size={15} className={status === 'running' ? 'animate-spin' : undefined} />
      {status === 'succeeded' ? '已完成' : runLabels[status]}
    </Badge>
  )
}
