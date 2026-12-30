import { Badge } from '../components/ui/badge.tsx'
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '../components/ui/table.tsx'
import { Checkbox } from '../components/ui/checkbox.tsx'
import { SelectField, SelectOption } from '../components/ui/select-field.tsx'
import { Input } from '../components/ui/input.tsx'
import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  FileText,
  Eye,
  History,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react'
import { runs } from '../api/runs.ts'
import { runLabels } from '../lib/run-view.ts'
import { durationLabel, startedAtLabel } from '../lib/run-present.ts'
import { RunStatusLabel } from '../components/workflow/run-summary.tsx'
import { RunActions } from '../components/workflow/run-actions.tsx'
import { Button } from '../components/ui/button.tsx'
import { RunDeleteDialog } from '../components/workflow/run-delete-dialog.tsx'
import { runStatusSchema, type RunSummary } from '../../../studio/run-summary.ts'

const control = 'h-9 min-w-0 rounded-md border bg-card px-2.5 text-sm text-foreground'

export function RunList() {
  const [rows, setRows] = useState<RunSummary[]>([])
  const [total, setTotal] = useState(0)
  const [names, setNames] = useState<string[]>([])
  const [revision, setRevision] = useState(0)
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
  const [loading, setLoading] = useState(true)
  const refresh = () => setRevision((value) => value + 1)
  const toggle = (id: string) =>
    setSelected((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  const from = start ? new Date(start + 'T00:00:00').getTime() : undefined
  const to = end ? new Date(end + 'T23:59:59.999').getTime() : undefined
  const invalidRange = from !== undefined && to !== undefined && from > to
  useEffect(() => {
    if (invalidRange) {
      setRows([])
      setTotal(0)
      setLoading(false)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    void runs
      .summary(
        {
          q: query,
          workflowName: workflow,
          status: runStatusSchema.safeParse(filter).data,
          from,
          to,
          page,
          pageSize,
        },
        controller.signal,
      )
      .then((result) => {
        if (controller.signal.aborted) return
        setRows(result.items)
        setNames(result.workflowOptions)
        setTotal(result.total)
        setError('')
        const last = Math.max(1, Math.ceil(result.total / pageSize))
        if (page > last) setPage(last)
        setLoading(false)
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setError(error instanceof Error ? error.message : '加载失败')
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [query, workflow, filter, from, to, page, pageSize, revision, invalidRange])
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const currentPage = Math.min(page, pages)
  const visibleIds = rows.filter((run) => run.canDelete).map((run) => run.id)
  // 选择与分页/筛选独立；删除预检和事务从服务器核对全局谱系。
  const picked = selected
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
          <div className="flex h-9 min-w-44 flex-1 items-center gap-2 rounded-md border bg-card px-3 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30">
            <Search size={16} className="shrink-0 text-muted-foreground" />
            <Input
              aria-label="搜索任务名称或工作流"
              maxLength={200}
              placeholder="搜索任务名称或工作流…"
              className="min-w-0 flex-1 border-0 bg-transparent! px-0 shadow-none focus-visible:ring-0 focus-visible:outline-none text-sm"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setPage(1)
              }}
            />
          </div>
          <SelectField
            aria-label="工作流筛选"
            value={workflow}
            onValueChange={(selectedValue) => {
              setWorkflow(selectedValue)
              setPage(1)
            }}
            className={control + ' max-w-40'}
          >
            <SelectOption value="">全部工作流</SelectOption>
            {names.map((name) => (
              <SelectOption key={name} value={name}>
                {name}
              </SelectOption>
            ))}
          </SelectField>
          <SelectField
            aria-label="状态筛选"
            value={filter}
            onValueChange={(selectedValue) => {
              setFilter(selectedValue)
              setPage(1)
            }}
            className={control}
          >
            <SelectOption value="">全部状态</SelectOption>
            {Object.entries(runLabels).map(([key, label]) => (
              <SelectOption value={key} key={key}>
                {key === 'succeeded' ? '已完成' : label}
              </SelectOption>
            ))}
          </SelectField>
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-xs text-muted-foreground">开始</span>
            <Input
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
            <Input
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
          {loading ? (
            <p className="p-10 text-center text-sm text-muted-foreground">加载运行记录…</p>
          ) : rows.length === 0 ? (
            <div className="p-12 text-center text-sm text-muted-foreground">
              <History className="mx-auto mb-3" size={26} />
              {query || workflow || filter || start || end
                ? '没有符合筛选条件的运行记录'
                : '暂无运行记录'}
            </div>
          ) : (
            <Table className="w-full min-w-[760px] text-left text-sm">
              <TableHeader className="bg-muted/60 text-xs font-medium">
                <TableRow>
                  <TableHead className="px-3">
                    <Checkbox
                      aria-label="选择当前可删除记录"
                      disabled={!visibleIds.length}
                      checked={allChecked}
                      onCheckedChange={() =>
                        setSelected((ids) =>
                          allChecked
                            ? ids.filter((id) => !visibleIds.includes(id))
                            : [...new Set([...ids, ...visibleIds])],
                        )
                      }
                    />
                  </TableHead>
                  {['任务名称', '工作流', '状态', '开始时间', '耗时', 'Token', '操作'].map(
                    (label) => (
                      <TableHead
                        className={
                          'px-3 py-3 whitespace-nowrap ' +
                          (label === '操作'
                            ? 'max-sm:sticky max-sm:right-0 max-sm:z-10 max-sm:bg-muted'
                            : '')
                        }
                        key={label}
                      >
                        {label}
                      </TableHead>
                    ),
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((run) => {
                  const usage = run.usage
                  return (
                    <TableRow key={run.id} className="border-t hover:bg-muted/30">
                      <TableCell className="px-3">
                        <Checkbox
                          aria-label={'选择 ' + run.id.slice(0, 8)}
                          disabled={!run.canDelete}
                          checked={picked.includes(run.id)}
                          onCheckedChange={() => toggle(run.id)}
                        />
                      </TableCell>
                      <TableCell className="max-w-72 px-3 py-3">
                        <Link
                          to={'/runs/' + run.id}
                          className="flex items-center gap-2 font-medium hover:underline"
                          title={run.title}
                        >
                          <FileText size={15} className="shrink-0 text-muted-foreground" />
                          <span className="truncate">{run.title}</span>
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-40 px-3 py-3">
                        <Badge
                          variant="secondary"
                          className="inline-block max-w-full truncate rounded-md px-2 py-1 text-xs"
                          title={run.workflowName}
                        >
                          {run.workflowName}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-3 py-3">
                        <RunStatusLabel status={run.status} />
                      </TableCell>
                      <TableCell className="px-3 py-3 text-xs whitespace-nowrap tabular-nums">
                        {startedAtLabel(run.createdAt)}
                      </TableCell>
                      <TableCell className="px-3 py-3 text-xs whitespace-nowrap tabular-nums">
                        {durationLabel(run)}
                      </TableCell>
                      <TableCell
                        className="px-3 py-3 text-xs whitespace-nowrap tabular-nums"
                        title={
                          usage.partial ? '部分模型调用未报告 Token' : '实际报告的 Token 使用量'
                        }
                      >
                        {usage.totalTokens === null
                          ? '—'
                          : (usage.partial ? '≥' : '') + usage.totalTokens.toLocaleString()}
                      </TableCell>
                      <TableCell className="px-3 py-2 max-sm:sticky max-sm:right-0 max-sm:z-10 max-sm:bg-card max-sm:border-l">
                        <div className="flex items-center gap-1">
                          <Link
                            to={'/runs/' + run.id}
                            className="inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap hover:underline"
                          >
                            <Eye size={15} aria-hidden="true" /> 查看
                          </Link>
                          <RunActions
                            run={run}
                            onDelete={() => setDeleting([run.id])}
                            onError={setError}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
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
              disabled={!picked.length}
              onClick={() => setDeleting(picked)}
            >
              <Trash2 />
              批量删除{picked.length ? ' (' + picked.length + ')' : ''}
            </Button>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>共 {total} 条</span>
            <SelectField
              aria-label="每页条数"
              value={pageSize}
              className="h-8 rounded-md border bg-card px-2"
              onValueChange={(selectedValue) => {
                setPageSize(Number(selectedValue))
                setPage(1)
              }}
            >
              {[10, 20, 50].map((size) => (
                <SelectOption key={size} value={size}>
                  每页 {size}
                </SelectOption>
              ))}
            </SelectField>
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
      {deleting.length > 0 && (
        <RunDeleteDialog
          ids={deleting}
          onClose={() => setDeleting([])}
          onError={setError}
          onDeleted={async (ids) => {
            setSelected((old) => old.filter((id) => !ids.includes(id)))
            setDeleting([])
            await refresh()
          }}
        />
      )}
    </section>
  )
}
