import { Check, CircleAlert, Clock, LoaderCircle, X } from 'lucide-react'
import type { WorkflowRun } from '../../../../src/types.ts'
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
    <span
      className={'inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium ' + color}
    >
      <Icon size={15} className={status === 'running' ? 'animate-spin' : undefined} />
      {status === 'succeeded' ? '已完成' : runLabels[status]}
    </span>
  )
}
