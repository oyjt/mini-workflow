import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { runs } from '../../api/runs.ts'
import { useWorkflowEvents } from '../../hooks/use-workflow-events.ts'
import { useRunStore } from '../../stores/run-store.ts'
import { runLabels } from '../../lib/run-view.ts'
import { RunLogPanel } from './run-log-panel.tsx'

function Recent({ id }: { id: string }) {
  useWorkflowEvents(id)
  const run = useRunStore((s) => s.run),
    events = useRunStore((s) => s.events)
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b bg-muted/30 px-3 py-1.5 text-xs">
        <span>最近运行 · {run ? runLabels[run.status] : '加载中'}</span>
        <Link className="text-primary" to={'/runs/' + id}>
          查看完整执行详情
        </Link>
      </div>
      <div className="min-h-0 flex-1">
        <RunLogPanel events={events} />
      </div>
    </div>
  )
}
/** 编辑器只订阅最近已有的实际运行，绝不模拟进度或改写历史。 */
export function EditorRecentRun({ workflowId }: { workflowId: string }) {
  const [id, setId] = useState(''),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true)
  useEffect(() => {
    let closed = false
    void runs
      .list()
      .then((list) => {
        if (!closed) {
          setId(list.find((r) => r.definition.id === workflowId)?.id ?? '')
          setLoading(false)
        }
      })
      .catch((e) => {
        if (!closed) {
          setError(e instanceof Error ? e.message : '加载失败')
          setLoading(false)
        }
      })
    return () => {
      closed = true
    }
  }, [workflowId])
  if (id) return <Recent id={id} />
  return (
    <div className="p-4 text-xs text-muted-foreground">
      {loading ? '加载执行记录…' : error || '当前工作流暂无执行记录。运行后将在此显示真实事件。'}
    </div>
  )
}
