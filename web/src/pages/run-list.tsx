import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  FileText,
  History,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react'
import { runs } from '../api/runs.ts'
import { runDocument, runLabels } from '../lib/run-view.ts'
import { runUsage } from '../lib/run-metrics.ts'
import { canDeleteRun, durationLabel, startedAtLabel, taskTitle } from '../lib/run-present.ts'
import { RunStatusLabel } from '../components/workflow/run-summary.tsx'
import { RunActions } from '../components/workflow/run-actions.tsx'
import { Button } from '../components/ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../components/ui/dialog.tsx'
import type { WorkflowRun } from '../../../src/types.ts'

const control = 'h-9 min-w-0 rounded-md border bg-card px-2.5 text-sm text-foreground'

export function RunList() {
  const [list, setList] = useState<WorkflowRun[]>([])
  const [query, setQuery] = useState('')
  const [workflow, setWorkflow] = useState('')
  const [filter, setFilter] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [deleting, setDeleting] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const refresh = async () => {
    setLoading(true)
    try {
      const history = await runs.list()
      setList(history.sort((a, b) => b.createdAt - a.createdAt))
      setSelected((ids) =>
        ids.filter((id) => history.some((run) => run.id === id && canDeleteRun(run))),
      )
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  const toggle = (id: string) =>
    setSelected((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  const remove = async () => {
    setBusy(true)
    try {
      await runs.remove(deleting)
      setSelected((ids) => ids.filter((id) => !deleting.includes(id)))
      setDeleting([])
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败')
      setDeleting([])
    } finally {
      setBusy(false)
    }
  }
  const names = [...new Set(list.map((run) => runDocument(run).name))].sort((a, b) =>
    a.localeCompare(b, 'zh-CN'),
  )
  const startBoundary = start ? new Date(start + 'T00:00:00').getTime() : -Infinity
  const endBoundary = end ? new Date(end + 'T23:59:59.999').getTime() : Infinity
  const invalidRange = startBoundary > endBoundary
  const filtered = list.filter((run) => {
    const name = runDocument(run).name
    return (
      (!query ||
        (taskTitle(run) + ' ' + name + ' ' + run.id)
          .toLowerCase()
          .includes(query.trim().toLowerCase())) &&
      (!workflow || name === workflow) &&
      (!filter || run.status === filter) &&
      run.createdAt >= startBoundary &&
      run.createdAt <= endBoundary
    )
  })
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, pages)
  const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const visibleIds = rows.filter(canDeleteRun).map((run) => run.id)
  const picked = selected.filter((id) => list.some((run) => run.id === id && canDeleteRun(run)))
  const allChecked = visibleIds.length > 0 && visibleIds.every((id) => picked.includes(id))

  return (
    <section className="flex min-h-full min-w-0 flex-col">
      <header className="flex min-h-14 shrink-0 items-center gap-3 border-b bg-card px-4 sm:px-6">
        <Button asChild size="icon-sm" variant="ghost">
          <Link to="/" aria-label="返回首页">
            <ArrowLeft size={17} />
          </Link>
        </Button>
        <h1 className="text-xl font-semibold">运行记录</h1>
        <Button
          className="ml-auto"
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => void refresh()}
        >
          <RefreshCw size={15} /> 刷新
        </Button>
      </header>
      <div className="flex min-w-0 flex-1 flex-col gap-3 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div className="flex h-9 min-w-44 flex-1 items-center gap-2 rounded-md border bg-card px-3">
            <Search size={16} className="shrink-0 text-muted-foreground" />
            <input
              aria-label="搜索任务名称或工作流"
              placeholder="搜索任务名称或工作流…"
              className="min-w-0 flex-1 bg-transparent! text-sm outline-none"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setPage(1)
              }}
            />
          </div>
          <select
            aria-label="工作流筛选"
            value={workflow}
            onChange={(e) => {
              setWorkflow(e.target.value)
              setPage(1)
            }}
            className={control + ' max-w-40'}
          >
            <option value="">全部工作流</option>
            {names.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="状态筛选"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setPage(1)
            }}
            className={control}
          >
            <option value="">全部状态</option>
            {Object.entries(runLabels).map(([key, label]) => (
              <option value={key} key={key}>
                {key === 'succeeded' ? '已完成' : label}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-xs text-muted-foreground">开始</span>
            <input
              type="date"
              aria-label="开始日期"
              value={start}
              onChange={(e) => {
                setStart(e.target.value)
                setPage(1)
              }}
              className={control + ' w-36'}
            />
            <span className="text-xs text-muted-foreground">结束</span>
            <input
              type="date"
              aria-label="结束日期"
              value={end}
              onChange={(e) => {
                setEnd(e.target.value)
                setPage(1)
              }}
              className={control + ' w-36'}
            />
          </div>
        </div>
        {invalidRange && (
          <p role="alert" className="text-sm text-destructive">
            开始日期不能晚于结束日期。
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="min-h-60 min-w-0 flex-1 overflow-auto rounded-md border bg-card">
          {loading && !list.length ? (
            <p className="p-10 text-center text-sm text-muted-foreground">加载运行记录…</p>
          ) : rows.length === 0 ? (
            <div className="p-12 text-center text-sm text-muted-foreground">
              <History className="mx-auto mb-3" size={26} />
              {list.length ? '没有符合筛选条件的运行记录' : '暂无运行记录'}
            </div>
          ) : (
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-muted/60 text-xs font-medium">
                <tr>
                  <th className="px-3">
                    <input
                      type="checkbox"
                      aria-label="选择当前可删除记录"
                      disabled={!visibleIds.length}
                      checked={allChecked}
                      onChange={() =>
                        setSelected((ids) =>
                          allChecked
                            ? ids.filter((id) => !visibleIds.includes(id))
                            : [...new Set([...ids, ...visibleIds])],
                        )
                      }
                    />
                  </th>
                  {['任务名称', '工作流', '状态', '开始时间', '耗时', 'Token', '操作'].map(
                    (label) => (
                      <th className="px-3 py-3 whitespace-nowrap" key={label}>
                        {label}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((run) => {
                  const usage = runUsage(run)
                  return (
                    <tr key={run.id} className="border-t hover:bg-muted/30">
                      <td className="px-3">
                        <input
                          type="checkbox"
                          aria-label={'选择 ' + run.id.slice(0, 8)}
                          disabled={!canDeleteRun(run)}
                          checked={picked.includes(run.id)}
                          onChange={() => toggle(run.id)}
                        />
                      </td>
                      <td className="max-w-72 px-3 py-3">
                        <Link
                          to={'/runs/' + run.id}
                          className="flex items-center gap-2 font-medium hover:underline"
                          title={taskTitle(run)}
                        >
                          <FileText size={15} className="shrink-0 text-muted-foreground" />
                          <span className="truncate">{taskTitle(run)}</span>
                        </Link>
                      </td>
                      <td className="max-w-40 px-3 py-3">
                        <span
                          className="inline-block max-w-full truncate rounded-md bg-muted px-2 py-1 text-xs"
                          title={runDocument(run).name}
                        >
                          {runDocument(run).name}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <RunStatusLabel status={run.status} />
                      </td>
                      <td className="px-3 py-3 text-xs whitespace-nowrap tabular-nums">
                        {startedAtLabel(run.createdAt)}
                      </td>
                      <td className="px-3 py-3 text-xs whitespace-nowrap tabular-nums">
                        {durationLabel(run)}
                      </td>
                      <td
                        className="px-3 py-3 text-xs whitespace-nowrap tabular-nums"
                        title={
                          usage.partial ? '部分模型调用未报告 Token' : '实际报告的 Token 使用量'
                        }
                      >
                        {usage.totalTokens === null
                          ? '—'
                          : (usage.partial ? '≥' : '') + usage.totalTokens.toLocaleString()}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1">
                          <Link
                            to={'/runs/' + run.id}
                            className="text-xs font-medium whitespace-nowrap hover:underline"
                          >
                            查看
                          </Link>
                          <RunActions
                            run={run}
                            onDelete={() => setDeleting([run.id])}
                            onError={setError}
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          仅可删除终态且无待核实节点的记录；返工须选择完整谱系。支持跨页选择。
        </p>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 pb-2">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">已选择 {picked.length} 项</span>
            <Button
              variant="outline"
              size="sm"
              className="text-destructive"
              disabled={!picked.length || busy}
              onClick={() => setDeleting(picked)}
            >
              <Trash2 />
              批量删除{picked.length ? ' (' + picked.length + ')' : ''}
            </Button>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>共 {filtered.length} 条</span>
            <select
              aria-label="每页条数"
              value={pageSize}
              className="h-8 rounded-md border bg-card px-2"
              onChange={(e) => {
                setPageSize(Number(e.target.value))
                setPage(1)
              }}
            >
              {[10, 20, 50].map((size) => (
                <option key={size} value={size}>
                  每页 {size}
                </option>
              ))}
            </select>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label="上一页"
              disabled={currentPage === 1}
              onClick={() => setPage(currentPage - 1)}
            >
              <ChevronLeft size={16} />
            </Button>
            {Array.from(new Set([1, currentPage - 1, currentPage, currentPage + 1, pages]))
              .filter((number) => number >= 1 && number <= pages)
              .sort((a, b) => a - b)
              .map((number, index, numbers) => (
                <span key={number} className="flex items-center gap-1">
                  {index > 0 && number - numbers[index - 1]! > 1 && <span aria-hidden>…</span>}
                  <Button
                    size="icon-sm"
                    variant={currentPage === number ? 'default' : 'ghost'}
                    aria-current={currentPage === number ? 'page' : undefined}
                    aria-label={'第 ' + number + ' 页'}
                    onClick={() => setPage(number)}
                  >
                    {number}
                  </Button>
                </span>
              ))}
            <Button
              size="icon-sm"
              variant="outline"
              aria-label="下一页"
              disabled={currentPage >= pages}
              onClick={() => setPage(currentPage + 1)}
            >
              <ChevronRight size={16} />
            </Button>
          </div>
        </footer>
      </div>
      <Dialog
        open={deleting.length > 0}
        onOpenChange={(open) => {
          if (!open && !busy) setDeleting([])
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogTitle>删除 {deleting.length} 条运行记录？</DialogTitle>
          <DialogDescription>
            此操作将同时删除对应的节点、执行尝试、事件及冻结产物，无法撤销。已保存工作流不受影响。
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setDeleting([])}>
              取消
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
              {busy ? '删除中…' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
