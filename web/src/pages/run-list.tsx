import { Card, CardContent } from '../components/ui/card.tsx'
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
import { InputGroup, InputGroupAddon, InputGroupInput } from '../components/ui/input-group.tsx'
import { Alert, AlertDescription } from '../components/ui/alert.tsx'
import { RunDateRange, dateRangeBounds } from '../components/workflow/run-date-range.tsx'
import type { DateRange } from 'react-day-picker'
import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  FileText,
  History,
  RefreshCw,
  RotateCcw,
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

type RunFilters = { query: string; workflow: string; status: string; dates?: DateRange }
const emptyFilters: RunFilters = { query: '', workflow: '', status: '' }
const control = 'h-9 min-w-0 rounded-md border bg-card px-2.5 text-sm text-foreground'

export function RunList() {
  const [rows, setRows] = useState<RunSummary[]>([])
  const [total, setTotal] = useState(0)
  const [names, setNames] = useState<string[]>([])
  const [revision, setRevision] = useState(0)
  // 表单只修改草稿；查询、重置提交条件，翻页与刷新始终使用已提交条件。
  const [draft, setDraft] = useState<RunFilters>(emptyFilters)
  const [applied, setApplied] = useState<RunFilters>(emptyFilters)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [deleting, setDeleting] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const refresh = () => setRevision((value) => value + 1)
  const toggle = (id: string) =>
    setSelected((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  const hasFilters = Boolean(applied.query || applied.workflow || applied.status || applied.dates)
  const search = () => {
    setApplied({ ...draft })
    setPage(1)
  }
  const reset = () => {
    setDraft(emptyFilters)
    setApplied({ ...emptyFilters })
    setPage(1)
  }
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    const { from, to } = dateRangeBounds(applied.dates)
    void runs
      .summary(
        {
          q: applied.query,
          workflowName: applied.workflow,
          status: runStatusSchema.safeParse(applied.status).data,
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
  }, [applied, page, pageSize, revision])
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
      </header>
      <div className="flex min-w-0 flex-1 flex-col gap-4 px-4 py-4 sm:px-6">
        <Card className="gap-0 py-4 shadow-none">
          <CardContent className="run-query-shell px-4">
            <form
              aria-label="运行查询表单"
              className="run-query-grid"
              onSubmit={(event) => {
                event.preventDefault()
                search()
              }}
            >
              <div className="run-query-task min-w-0">
                <label htmlFor="run-query" className="text-sm font-medium">
                  任务名称
                </label>
                <InputGroup className="bg-card">
                  <InputGroupAddon>
                    <Search />
                  </InputGroupAddon>
                  <InputGroupInput
                    id="run-query"
                    aria-label="搜索任务名称或工作流"
                    maxLength={200}
                    placeholder="输入任务名称或工作流"
                    value={draft.query}
                    onChange={(event) => setDraft((old) => ({ ...old, query: event.target.value }))}
                  />
                </InputGroup>
              </div>
              <div className="run-query-workflow min-w-0">
                <label htmlFor="run-workflow" className="text-sm font-medium">
                  工作流
                </label>
                <SelectField
                  id="run-workflow"
                  aria-label="工作流筛选"
                  value={draft.workflow}
                  onValueChange={(workflow) => setDraft((old) => ({ ...old, workflow }))}
                  className={control + ' w-full'}
                  containerClassName="w-full"
                >
                  <SelectOption value="">全部工作流</SelectOption>
                  {names.map((name) => (
                    <SelectOption key={name} value={name}>
                      {name}
                    </SelectOption>
                  ))}
                </SelectField>
              </div>
              <div className="run-query-status min-w-0">
                <label htmlFor="run-status" className="text-sm font-medium">
                  运行状态
                </label>
                <SelectField
                  id="run-status"
                  aria-label="状态筛选"
                  value={draft.status}
                  onValueChange={(status) => setDraft((old) => ({ ...old, status }))}
                  className={control + ' w-full'}
                  containerClassName="w-full"
                >
                  <SelectOption value="">全部状态</SelectOption>
                  {Object.entries(runLabels).map(([key, label]) => (
                    <SelectOption key={key} value={key}>
                      {key === 'succeeded' ? '已完成' : label}
                    </SelectOption>
                  ))}
                </SelectField>
              </div>
              <div className="run-query-date min-w-0">
                <label htmlFor="run-dates" className="text-sm font-medium">
                  运行日期
                </label>
                <RunDateRange
                  id="run-dates"
                  value={draft.dates}
                  onChange={(dates) => setDraft((old) => ({ ...old, dates }))}
                />
              </div>
              <div className="run-query-actions flex justify-end gap-2">
                <Button type="button" variant="outline" className="h-9" onClick={reset}>
                  <RotateCcw /> 重置
                </Button>
                <Button type="submit" className="h-9" disabled={loading}>
                  <Search /> 查询
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Card className="min-w-0 flex-1 gap-0 overflow-hidden py-0 shadow-none">
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <h2 className="text-base font-semibold">运行列表</h2>
            <span className="text-xs text-muted-foreground">共 {total} 条</span>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              <span className="text-xs text-muted-foreground">已选 {picked.length} 项</span>
              <Button
                variant="outline"
                size="sm"
                className="text-destructive"
                disabled={!picked.length}
                onClick={() => setDeleting(picked)}
              >
                <Trash2 /> 批量删除{picked.length ? ' (' + picked.length + ')' : ''}
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="刷新"
                title="刷新"
                disabled={loading}
                onClick={refresh}
              >
                <RefreshCw size={15} />
              </Button>
            </div>
          </div>
          <div className="min-h-48 min-w-0 flex-1 overflow-auto">
            {loading ? (
              <p className="p-10 text-center text-sm text-muted-foreground">加载运行记录…</p>
            ) : rows.length === 0 ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                <History className="mx-auto mb-3" size={26} />
                {hasFilters ? '没有符合筛选条件的运行记录' : '暂无运行记录'}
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
                            'px-3 py-2.5 whitespace-nowrap ' +
                            (label === '操作'
                              ? 'max-xl:sticky max-xl:right-0 max-xl:z-10 max-xl:bg-muted'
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
                        <TableCell className="max-w-72 px-3 py-2.5">
                          <Link
                            to={'/runs/' + run.id}
                            className="flex items-center gap-2 font-medium hover:underline"
                            title={run.title}
                          >
                            <FileText size={15} className="shrink-0 text-muted-foreground" />
                            <span className="truncate">{run.title}</span>
                          </Link>
                        </TableCell>
                        <TableCell className="max-w-40 px-3 py-2.5">
                          <Badge
                            variant="secondary"
                            className="inline-block max-w-full truncate rounded-md px-2 py-1 text-xs"
                            title={run.workflowName}
                          >
                            {run.workflowName}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-3 py-2.5">
                          <RunStatusLabel status={run.status} />
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-xs whitespace-nowrap tabular-nums">
                          {startedAtLabel(run.createdAt)}
                        </TableCell>
                        <TableCell className="px-3 py-2.5 text-xs whitespace-nowrap tabular-nums">
                          {durationLabel(run)}
                        </TableCell>
                        <TableCell
                          className="px-3 py-2.5 text-xs whitespace-nowrap tabular-nums"
                          title={
                            usage.partial ? '部分模型调用未报告 Token' : '实际报告的 Token 使用量'
                          }
                        >
                          {usage.totalTokens === null
                            ? '—'
                            : (usage.partial ? '≥' : '') + usage.totalTokens.toLocaleString()}
                        </TableCell>
                        <TableCell className="px-3 py-2 max-xl:sticky max-xl:right-0 max-xl:z-10 max-xl:bg-card max-xl:border-l">
                          <RunActions
                            run={run}
                            onDelete={() => setDeleting([run.id])}
                            onError={setError}
                          />
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            )}
          </div>

          <footer className="flex flex-wrap items-center justify-end gap-3 border-t px-4 py-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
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
        </Card>
        <p className="text-xs text-muted-foreground">
          仅可删除终态且无待核实节点的记录；返工须选择完整谱系。支持跨页选择。
        </p>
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
