import type { WorkflowEvent } from '../../../../src/types.ts'
import { runLabels } from '../../lib/run-view.ts'
import { statusInfo } from '../../nodes/registry.tsx'
import { RawJson } from './run-content.tsx'

const labels: Record<WorkflowEvent['type'], string> = {
  run_created: '创建运行',
  run_status: '运行状态',
  node_status: '节点状态',
  attempt_started: '开始尝试',
  attempt_finished: '结束尝试',
  approval_decided: '人工审批',
  pause_requested: '请求暂停',
  cancel_requested: '请求取消',
  reconciled: '人工处理',
  route_selected: '分支决定',
  node_log: '执行日志',
}
const statuses = {
  ...runLabels,
  ...Object.fromEntries(Object.entries(statusInfo).map(([key, info]) => [key, info.label])),
} as Record<string, string>
const status = (value: unknown) => statuses[String(value)] ?? String(value)
function message(event: WorkflowEvent, titleOf: (id: string) => string): string {
  const detail = event.detail
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return ''
  const attempt = typeof detail.attempt === 'number' ? '第 ' + detail.attempt + ' 次' : ''
  switch (event.type) {
    case 'run_created':
      return status(detail.status)
    case 'run_status':
    case 'node_status':
      return status(detail.from) + ' → ' + status(detail.to)
    case 'attempt_started':
      return attempt
    case 'attempt_finished':
      return [attempt, status(detail.status), detail.error].filter(Boolean).join(' · ')
    case 'approval_decided':
      return detail.approved === true ? '批准' : '拒绝'
    case 'reconciled':
      return [
        attempt,
        detail.action === 'retry'
          ? '授权重试'
          : detail.action === 'failed'
            ? '按失败处理'
            : '实际结果确认',
        detail.reason,
      ]
        .filter(Boolean)
        .join(' · ')
    case 'route_selected':
      return (
        titleOf(String(detail.from)) +
        ' → ' +
        titleOf(String(detail.to)) +
        ' · ' +
        ({ success: '已激活', failure: '失败', skip: '未激活' }[String(detail.state)] ??
          String(detail.state))
      )
    case 'node_log':
      return typeof detail.message === 'string' ? detail.message : ''
    default:
      return ''
  }
}
export function RunLogPanel({
  events,
  nodeId,
  titleOf = (id) => id,
}: {
  events: WorkflowEvent[]
  nodeId?: string
  titleOf?: (id: string) => string
}) {
  const list = nodeId ? events.filter((e) => e.nodeId === nodeId) : events
  return (
    <div className="h-full overflow-auto p-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold">执行事件</h3>
        <span className="text-xs text-muted-foreground">{list.length} 条</span>
      </div>
      {list.length === 0 ? (
        <p className="py-3 text-xs text-muted-foreground">暂无真实执行事件</p>
      ) : (
        <>
          <ol className="space-y-1.5 text-xs">
            {[...list].reverse().map((event) => (
              <li key={event.id} className="space-y-1 border-b pb-2">
                <div className="flex flex-wrap items-center gap-2">
                  <time className="text-muted-foreground">
                    {new Date(event.time).toLocaleTimeString()}
                  </time>
                  <span className="font-semibold">{labels[event.type]}</span>
                  {!nodeId && event.nodeId && <span>{titleOf(event.nodeId)}</span>}
                </div>
                <p className="break-words text-muted-foreground">{message(event, titleOf)}</p>
              </li>
            ))}
          </ol>
          <div className="mt-2">
            <RawJson title="原始事件（JSON 调试）" name="原始执行事件" value={list} />
          </div>
        </>
      )}
    </div>
  )
}
