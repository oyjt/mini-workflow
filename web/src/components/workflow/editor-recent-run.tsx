import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { runs } from '../../api/runs.ts'
import { useWorkflowEvents } from '../../hooks/use-workflow-events.ts'
import { useRunStore } from '../../stores/run-store.ts'
import { runLabels, elapsed } from '../../lib/run-view.ts'
import type { RunSummary } from '../../../../studio/run-summary.ts'
import { Button } from '../ui/button.tsx'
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
    [history, setHistory] = useState<RunSummary[]>([]),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1),
    [total, setTotal] = useState(0)
  useEffect(() => {
    setPage(1)
    setId('')
    setHistory([])
  }, [workflowId])
  useEffect(() => {
    let closed = false
    setLoading(true)
    void runs
      .summary({ workflowId, page, pageSize: 20 })
      .then((result) => {
        if (!closed) {
          const matching = result.items
          setTotal(result.total)
          setHistory(matching)
          setId(matching[0]?.id ?? '')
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
  }, [workflowId, page])
  if (id)
    return (
      <div className="grid min-h-0 grid-cols-1 gap-4 p-4 lg:grid-cols-[minmax(220px,36%)_minmax(0,1fr)]">
        <section className="rounded-lg border bg-card">
          <h2 className="border-b px-3 py-2 text-sm font-semibold">工作流运行记录</h2>
          {history.map((run) => (
            <button
              key={run.id}
              type="button"
              onClick={() => setId(run.id)}
              className={
                'w-full border-b p-3 text-left text-xs hover:bg-muted/50 ' +
                (id === run.id ? 'bg-muted' : '')
              }
            >
              <strong>{runLabels[run.status]}</strong>
              <span className="ml-2 text-muted-foreground">
                {new Date(run.createdAt).toLocaleString()}
              </span>
              <p className="mt-1 text-muted-foreground">
                {(elapsed(run) / 1000).toFixed(2)}s · {run.usage.totalTokens ?? '未知'} tokens
              </p>
            </button>
          ))}
          <div className="flex gap-2 items-center p-2 text-xs">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              上一页
            </Button>
            <span>
              {page} / {Math.max(1, Math.ceil(total / 20))}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={page * 20 >= total}
              onClick={() => setPage(page + 1)}
            >
              下一页
            </Button>
          </div>
        </section>
        <section className="min-h-72 rounded-lg border bg-card">
          <Recent key={id} id={id} />
        </section>
      </div>
    )
  return (
    <div className="p-4 text-xs text-muted-foreground">
      {loading ? '加载执行记录…' : error || '当前工作流暂无执行记录。运行后将在此显示真实事件。'}
    </div>
  )
}
