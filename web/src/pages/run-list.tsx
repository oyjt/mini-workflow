import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { History, RefreshCw, ArrowUpRight } from 'lucide-react'
import { runs } from '../api/runs.ts'
import { runDocument, runLabels, elapsed } from '../lib/run-view.ts'
import { Button } from '../components/ui/button.tsx'
import type { WorkflowRun } from '../../../src/types.ts'
export function RunList() {
  const [list, setList] = useState<WorkflowRun[]>([]),
    [filter, setFilter] = useState(''),
    [error, setError] = useState('')
  const refresh = async () => {
    try {
      setList(await runs.list())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败')
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  const filtered = list.filter((r) => !filter || r.status === filter)
  return (
    <section className="mx-auto max-w-6xl px-7 py-10">
      <div className="flex items-end justify-between">
        <div>
          <div className="text-xs font-semibold tracking-widest text-primary">WORKSPACE / RUNS</div>
          <h1 className="mt-3 text-3xl font-semibold">执行记录</h1>
          <p className="mt-2 text-sm text-muted-foreground">在冻结快照中查看真实执行路径与状态。</p>
        </div>
        <Button variant="outline" onClick={() => void refresh()}>
          <RefreshCw size={15} />
          刷新
        </Button>
      </div>
      <div className="mt-6 flex items-center gap-3">
        <label className="text-sm">
          状态筛选{' '}
          <select
            aria-label="状态筛选"
            className="ml-2 rounded-md border px-3 py-2"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">全部</option>
            {Object.entries(runLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-destructive">
          {error}
        </p>
      )}
      <div className="mt-5 overflow-auto rounded-xl border bg-card">
        {filtered.length === 0 ? (
          <div className="p-12 text-center text-sm text-muted-foreground">
            <History size={26} className="mx-auto mb-3" />
            暂无运行记录
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                {['工作流', '状态', '开始时间', '结束时间', '耗时', '失败节点', '详情'].map((h) => (
                  <th className="px-4 py-3" key={h}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((run) => (
                <tr key={run.id} className="border-t">
                  <td className="px-4 py-3 font-medium">
                    {runDocument(run).name}
                    <div className="text-[11px] text-muted-foreground">{run.id.slice(0, 8)}</div>
                  </td>
                  <td className="px-4 py-3">{runLabels[run.status]}</td>
                  <td className="px-4 py-3 text-xs">{new Date(run.createdAt).toLocaleString()}</td>
                  <td className="px-4 py-3 text-xs">
                    {['succeeded', 'failed', 'cancelled'].includes(run.status)
                      ? new Date(run.updatedAt).toLocaleString()
                      : '—'}
                  </td>
                  <td className="px-4 py-3">{(elapsed(run) / 1000).toFixed(2)} s</td>
                  <td className="px-4 py-3">
                    {Object.values(run.nodes).filter((n) => n.status === 'failed').length}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      className="inline-flex items-center gap-1 text-primary"
                      to={'/runs/' + run.id}
                    >
                      查看
                      <ArrowUpRight size={14} />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  )
}
