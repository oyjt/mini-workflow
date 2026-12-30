import { Badge } from '../components/ui/badge.tsx'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../components/ui/tabs.tsx'
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '../components/ui/collapsible.tsx'
import { Textarea } from '../components/ui/textarea.tsx'
import { Input } from '../components/ui/input.tsx'
import { useReactFlow } from '@xyflow/react'
import { useMemo, useState, useEffect, useRef } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
  Pause,
  Play,
  Square,
  ShieldCheck,
  Wifi,
  WifiOff,
  List,
  GitBranch,
  FileText,
  CheckCircle2,
  Clock,
  CircleAlert,
  RefreshCw,
  Copy,
  Trash2,
  Layers3,
  FolderOpen,
  ChevronDown,
} from 'lucide-react'
import { z } from 'zod'
import { TaskInputDialog } from '../components/workflow/task-input-dialog.tsx'
import { Button } from '../components/ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../components/ui/dialog.tsx'
import { workflows } from '../api/client.ts'
import { copyDocument } from '../lib/import-export.ts'
import { validateDocument } from '../../../studio/document.ts'
import { agentConfigSchema, toolLabels } from '../../../studio/agent.ts'
import { ReactFlowProvider, WorkflowCanvas } from '../components/workflow/workflow-canvas.tsx'
import { RunLogPanel } from '../components/workflow/run-log-panel.tsx'
import { useWorkflowEvents } from '../hooks/use-workflow-events.ts'
import { useRunStore } from '../stores/run-store.ts'
import { runs, type LineageRecord, type ReworkPreview } from '../api/runs.ts'
import { RunDeleteDialog } from '../components/workflow/run-delete-dialog.tsx'
import { runDocument, runFlow, runLabels, finalArtifacts } from '../lib/run-view.ts'
import { taskTitle, durationLabel, canDeleteRun, startedAtLabel } from '../lib/run-present.ts'
import {
  failureLabel,
  failureAdvice,
  nodeDuration,
  reportUsage,
  runUsage,
  verificationSchema,
  verificationSummary,
  type Usage,
} from '../lib/run-metrics.ts'
import {
  ContentView as JsonView,
  ContentActions,
  downloadArtifact,
  artifactText,
} from '../components/workflow/run-content.tsx'
import { timelineNodes } from '../lib/run-view.ts'
import { formatPaths } from '../../../studio/reconcile.ts'
import { checkReconcileOutput, requiredPaths } from '../lib/reconcile-output.ts'
import { statusInfo } from '../nodes/registry.tsx'
/** 摘要只引用真实执行值，不把长 JSON 或工具凭据复制进时间线。 */
function briefValue(value: unknown, limit = 115): string {
  if (value === undefined) return '未记录'
  if (value === null) return '无'
  const shorten = (text: string) => {
    const clean = text.replace(/\s+/g, ' ').trim()
    return clean.length > limit ? clean.slice(0, limit) + '…' : clean
  }
  if (typeof value === 'string') return shorten(value) || '空文本'
  if (typeof value !== 'object') return String(value)
  if (Array.isArray(value)) return value.length + ' 项数据'
  const report = verificationSchema.safeParse(value).data
  if (report) {
    const passed = report.checks.filter((check) => check.passed).length
    const reason = report.checks.find((check) => !check.passed)?.reason ?? report.checks[0]?.reason
    return shorten(
      (report.passed ? '通过' : '未通过') +
        '（' +
        passed +
        '/' +
        report.checks.length +
        ' 项）' +
        (reason ? ' · ' + reason : ''),
    )
  }
  if (
    'url' in value &&
    typeof value.url === 'string' &&
    'text' in value &&
    typeof value.text === 'string'
  ) {
    const title = 'title' in value && typeof value.title === 'string' ? value.title : value.url
    return (
      shorten(title) +
      ' · 正文 ' +
      Array.from(value.text).length.toLocaleString() +
      ' 字' +
      ('provider' in value && value.provider === 'manual' ? ' · 用户提供，未独立联网验证' : '')
    )
  }
  if ('text' in value && typeof value.text === 'string') return shorten(value.text)
  if ('url' in value && typeof value.url === 'string') return shorten(value.url)
  const fields = Object.keys(value)
  return fields.length ? shorten('结构化字段：' + fields.join('、')) : '空对象'
}
function UsageView({ usage }: { usage: Usage }) {
  return (
    <div className="grid grid-cols-3 gap-1 rounded-lg border bg-muted/30 p-2 text-xs">
      {(
        [
          ['输入', usage.inputTokens],
          ['输出', usage.outputTokens],
          ['总量', usage.totalTokens],
        ] as const
      ).map(([label, value]) => (
        <div key={label}>
          <div className="text-muted-foreground">{label}</div>
          <div className="font-medium">
            {value === null ? '未知' : value.toLocaleString()} {value !== null && 'tokens'}
          </div>
        </div>
      ))}
    </div>
  )
}
function VerificationView({ value }: { value: unknown }) {
  const report = verificationSchema.safeParse(value).data
  if (!report) return null
  return (
    <section className="space-y-2 rounded-lg border p-3" aria-label="验收结果">
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold">
          {report.mode === 'assert' ? 'Assert 验收' : 'LLM Judge 验收'}
        </span>
        <span
          className={report.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'}
        >
          {report.passed ? '通过' : '未通过'}
        </span>
      </div>
      {value !== null &&
        value !== undefined &&
        typeof value === 'object' &&
        'failureKind' in value &&
        typeof value.failureKind === 'string' && (
          <p className="rounded bg-muted p-2 text-xs">
            {(
              {
                missing_evidence: '缺少实际原文或可靠远程摘录：补充资料或配置访问，不自动返工。',
                invalid_evidence: '无法安全核验证据：补充资料，不自动返工。',
                format_error: '引用格式或来源不符合：可利用已有证据有限返工。',
                content_quality: '内容质量未通过，可按配置有限返工。',
                requirement_mismatch: '不符合任务验收要求。',
              } as Record<string, string>
            )[value.failureKind] ?? '验收未通过'}
          </p>
        )}
      {report.checks.map((check, index) => (
        <div key={index} className="border-t pt-2 text-xs">
          <p className="font-medium">
            {check.passed ? '✓' : '✕'} {check.criterion}
          </p>
          <p className="mt-1 text-muted-foreground">{check.reason}</p>
          {check.evidence && (
            <p className="mt-1 whitespace-pre-wrap break-words rounded bg-muted/50 p-1.5">
              {check.evidence}
            </p>
          )}
        </div>
      ))}
    </section>
  )
}
const evidenceViewSchema = z.object({
  url: z.string(),
  title: z.string(),
  publishedAt: z.string().nullable(),
  fetchedAt: z.string(),
  summary: z.string(),
  status: z.enum(['verified', 'unverified', 'extracted']),
})
const resultViewSchema = z.object({
  name: z.string(),
  status: z.string(),
  error: z.string().optional(),
  output: z.unknown().optional(),
})
function ToolResultView({ value, config }: { value: unknown; config?: unknown }) {
  const data = z
    .object({
      toolResults: z.array(resultViewSchema).optional(),
      evidence: z.array(evidenceViewSchema).optional(),
      network: z
        .object({
          provider: z.literal('tavily'),
          searchRequests: z.number(),
          extractRequests: z.number(),
          searchCredits: z.number().nullable().optional(),
          extractCredits: z.number().nullable().optional(),
        })
        .optional(),
      nativeSearch: z
        .object({
          count: z.number().nullable(),
          status: z.string().optional(),
          observedCalls: z.number().optional(),
        })
        .optional(),
      nativeExtraction: z
        .object({ count: z.number().nullable(), observedItems: z.number() })
        .optional(),
    })
    .safeParse(value).data
  const allowed = config !== undefined ? agentConfigSchema.safeParse(config).data?.tools : undefined
  if (
    !data?.toolResults?.length &&
    !data?.evidence?.length &&
    !data?.nativeSearch &&
    !data?.network &&
    !allowed?.length
  )
    return null
  const status: Record<string, string> = {
    sources: '实际返回来源',
    no_sources: '搜索调用已报告，但未获得来源',
    not_called: '服务商报告未调用',
    unknown: '服务商未报告实际调用',
  }
  return (
    <section className="space-y-2 rounded-lg border p-3 text-xs" aria-label="实际工具与证据">
      <h3 className="font-semibold">实际工具与证据</h3>
      {allowed?.length ? (
        <p className="text-muted-foreground">
          授权：{allowed.map((t) => toolLabels[t]).join('、')}
        </p>
      ) : null}
      {data?.network && (
        <p>
          Tavily · 搜索请求 {data.network.searchRequests} 次 · 提取请求{' '}
          {data.network.extractRequests} 次 · 搜索 credits{' '}
          {data.network.searchRequests ? (data.network.searchCredits ?? '未知') : '未请求'} · 提取
          credits{' '}
          {data.network.extractRequests ? (data.network.extractCredits ?? '未知') : '未请求'}
          （未执行的请求不计）
        </p>
      )}
      {data?.nativeSearch && (
        <p>
          历史原生搜索：{status[data.nativeSearch.status ?? 'unknown'] ?? '实际状态未知'} ·{' '}
          {data.nativeSearch.count === null ? '次数未知' : data.nativeSearch.count + ' 次'}
          {data.nativeSearch.observedCalls !== undefined
            ? ' · 实际收到 ' + data.nativeSearch.observedCalls + ' 条调用记录'
            : ''}
        </p>
      )}
      {data?.nativeExtraction && (
        <p>
          历史远程提取：
          {data.nativeExtraction.count === null
            ? '次数未知'
            : data.nativeExtraction.count + ' 次'}{' '}
          · {data.nativeExtraction.observedItems} 条实际返回记录
        </p>
      )}
      {!data?.toolResults?.length && !data?.nativeSearch && !data?.network && (
        <p className="text-muted-foreground">未记录实际工具调用</p>
      )}
      {data?.toolResults?.map((tool, i) => (
        <div key={i} className="rounded border p-2 space-y-1">
          <p>
            {tool.name} ·{' '}
            {tool.status === 'succeeded'
              ? '成功'
              : tool.status === 'returned'
                ? '已返回摘录（未报告完整状态）'
                : tool.status === 'failed'
                  ? '失败'
                  : '未知'}
          </p>
          {tool.error && <p className="text-destructive">{tool.error}</p>}
          {tool.name === 'code_interpreter' &&
            z
              .object({
                outputs: z.array(z.object({ type: z.string(), logs: z.string().optional() })),
              })
              .safeParse(tool.output)
              .data?.outputs.map((part, index) =>
                part.type === 'logs' ? (
                  <pre
                    key={index}
                    className="whitespace-pre-wrap break-words overflow-auto max-h-48"
                  >
                    {part.logs?.slice(0, 4000)}
                  </pre>
                ) : (
                  <p key={index}>远端图片未下载或保存</p>
                ),
              )}
          {['web_extractor', 'web_fetch'].includes(tool.name) &&
            (() => {
              const item = z
                .object({
                  urls: z.array(z.string()),
                  excerpt: z.string(),
                  truncated: z.boolean(),
                  shortened: z.boolean().optional(),
                })
                .safeParse(tool.output).data
              return (
                item && (
                  <Collapsible>
                    <CollapsibleTrigger className="cursor-pointer">
                      实际远程摘录{item.truncated || item.shortened ? '（已截取部分正文）' : ''}
                    </CollapsibleTrigger>
                    <CollapsibleContent className="pt-2">
                      <p className="break-all whitespace-pre-wrap">{item.urls.join('\n')}</p>
                      <p className="whitespace-pre-wrap break-words">{item.excerpt}</p>
                    </CollapsibleContent>
                  </Collapsible>
                )
              )
            })()}
          {tool.output !== null &&
            tool.output !== undefined &&
            typeof tool.output === 'object' &&
            'title' in tool.output &&
            typeof tool.output.title === 'string' && (
              <p className="text-muted-foreground">{tool.output.title}</p>
            )}
          {tool.output !== null &&
            tool.output !== undefined &&
            typeof tool.output === 'object' &&
            'result' in tool.output &&
            typeof tool.output.result === 'number' && <p>结果：{tool.output.result}</p>}
          {tool.output !== null &&
            tool.output !== undefined &&
            typeof tool.output === 'object' &&
            'name' in tool.output &&
            typeof tool.output.name === 'string' && <p>附件：{tool.output.name}</p>}
        </div>
      ))}
      {data?.evidence?.map((item) => (
        <Collapsible key={item.url} className="rounded border p-2">
          <CollapsibleTrigger className="font-medium">
            {item.title} ·{' '}
            {item.status === 'verified'
              ? '原文已读取'
              : item.status === 'extracted'
                ? '远程摘录（非独立核验全文）'
                : '未核验原文'}
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            <p className="break-all text-muted-foreground">{item.url}</p>
            <p>
              发布日期：{item.publishedAt ?? '未知'}；获取时间：{item.fetchedAt}
            </p>
            <p className="break-words whitespace-pre-wrap mt-1">{item.summary.slice(0, 4000)}</p>
          </CollapsibleContent>
        </Collapsible>
      ))}
    </section>
  )
}
function OutputView({
  title,
  value,
  verification = false,
}: {
  title: string
  value: unknown
  verification?: boolean
}) {
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'object' &&
          value !== null &&
          'text' in value &&
          typeof value.text === 'string'
        ? value.text
        : undefined
  const usage = reportUsage(value)
  if (verification && verificationSchema.safeParse(value).success)
    return (
      <div className="space-y-2">
        <VerificationView value={value} />
        <ContentActions name={title} value={value} format="json" icons />
        {typeof value === 'object' &&
          value !== null &&
          'model' in value &&
          typeof value.model === 'string' && (
            <p className="text-xs text-muted-foreground">模型：{value.model}</p>
          )}
        {usage && <UsageView usage={usage} />}
      </div>
    )
  return (
    <section className="space-y-2">
      <JsonView
        title={title}
        value={text ?? value}
        raw={value}
        previewTabs
        actions={(format) => <ContentActions name={title} value={value} icons format={format} />}
      />
      {value !== null &&
        typeof value === 'object' &&
        'structured' in value &&
        value.structured !== undefined && (
          <Collapsible className="rounded border p-2 text-xs">
            <CollapsibleTrigger className="cursor-pointer">结构化字段</CollapsibleTrigger>
            <CollapsibleContent className="pt-2">
              <JsonView title="结构化字段" value={value.structured} />
            </CollapsibleContent>
          </Collapsible>
        )}
      {usage && <UsageView usage={usage} />}
      {value !== null &&
        typeof value === 'object' &&
        'provider' in value &&
        value.provider === 'manual' && (
          <p className="rounded-md bg-muted p-2 text-xs">
            用户提供原文，未独立联网验证。来源网址仅为用户标记。
          </p>
        )}
      {value !== null &&
        typeof value === 'object' &&
        'truncated' in value &&
        value.truncated === true && (
          <p className="rounded-md bg-muted p-2 text-xs">
            网页正文达到长度限制，已截断；总结不代表完整网页内容。
          </p>
        )}
      {value !== null &&
        typeof value === 'object' &&
        'nativeSearch' in value &&
        value.nativeSearch !== null &&
        typeof value.nativeSearch === 'object' &&
        'count' in value.nativeSearch && (
          <p className="text-xs text-muted-foreground">
            历史模型原生联网：
            {typeof value.nativeSearch.count === 'number'
              ? value.nativeSearch.count + ' 次搜索'
              : '已请求，服务商未报告完整搜索次数'}
          </p>
        )}
      {typeof value === 'object' &&
        value !== null &&
        'model' in value &&
        typeof value.model === 'string' && (
          <p className="text-xs text-muted-foreground">模型：{value.model}</p>
        )}
    </section>
  )
}
function RunDetailContent() {
  const { setCenter } = useReactFlow()
  const [view, setView] = useState<'timeline' | 'dag' | 'result'>('timeline')
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [childResult, setChildren] = useState<{
    parent: string
    children: LineageRecord[]
  }>({ parent: '', children: [] })
  const children = childResult.parent === id ? childResult.children : []
  const [feedback, setFeedback] = useState('')
  const [targetPreview, setTargetPreview] = useState<{ key: string; value: ReworkPreview } | null>(
    null,
  )
  const [fallback, setFallback] = useState(false)
  const [confirm, setConfirm] = useState<'rerun' | 'delete' | null>(null)
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [showSecondary, setShowSecondary] = useState(false)
  const aside = useRef<HTMLElement>(null)
  useEffect(() => {
    setFeedback('')
    setFallback(false)
  }, [id])
  useWorkflowEvents(id)
  const run = useRunStore((s) => s.run),
    events = useRunStore((s) => s.events),
    connection = useRunStore((s) => s.connection),
    error = useRunStore((s) => s.error)
  const [selected, setSelected] = useState(''),
    [busy, setBusy] = useState(false),
    [reason, setReason] = useState(''),
    [result, setResult] = useState('')
  useEffect(() => {
    setReason('')
    setResult('')
  }, [selected])
  const requiredBindings = useMemo(
    () =>
      run?.nodes[selected]?.status === 'uncertain' && !run.cancelRequested
        ? requiredPaths(run.definition, selected)
        : [],
    [run, selected],
  )
  const currentStatus = run?.id === id ? run.status : undefined
  useEffect(() => {
    if (!currentStatus || !['succeeded', 'failed', 'cancelled'].includes(currentStatus)) return
    let current = true
    void runs
      .lineage(id)
      .then((value) => {
        if (current) setChildren({ parent: id, children: value })
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [id, currentStatus])
  useEffect(() => {
    if (!selected || !currentStatus || !['succeeded', 'failed'].includes(currentStatus)) return
    let current = true
    void runs
      .reworkPreview(id, selected)
      .then((value) => {
        if (current) setTargetPreview({ key: id + ':' + selected, value })
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [id, selected, currentStatus, children.length])
  const reworkPlan = targetPreview?.key === id + ':' + selected ? targetPreview.value : null
  const selectNode = (id: string) => {
    setSelected(id)
    if (window.matchMedia('(max-width: 1023px)').matches)
      requestAnimationFrame(() => aside.current?.scrollIntoView({ block: 'start' }))
  }
  const flow = useMemo(
    () => (run ? runFlow(run, events, selected) : undefined),
    [run, events, selected],
  )
  if (!run || run.id !== id || !flow)
    return (
      <div className="p-8 text-sm">
        {error || '正在加载运行快照…'}{' '}
        <Link to="/runs" className="text-primary">
          返回
        </Link>
      </div>
    )
  const doc = runDocument(run),
    node = run.nodes[selected],
    def = run.definition.nodes.find((n) => n.id === selected),
    meta = doc.meta[selected]
  const action = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
      useRunStore.getState().setError('')
    } catch (e) {
      useRunStore.getState().setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }
  const terminal = ['succeeded', 'failed', 'cancelled'].includes(run.status)
  const allTimeline = timelineNodes(run, events)
  const business = allTimeline.filter(
    ({ node }) => !['start', 'end'].includes(doc.meta[node.id]?.type ?? ''),
  )
  const timeline = business.length ? business : allTimeline
  const usage = runUsage(run)
  const artifacts = finalArtifacts(run)
  const attention = Object.values(run.nodes).filter(
    (n) => n.status === 'waiting_approval' || n.status === 'uncertain',
  )
  const rawInput = artifactText(run.input)
  const urlText = rawInput.match(/https?:\/\/[^\s<>"'，。；！？]+/i)?.[0]
  const title = urlText && rawInput.trim() === urlText ? doc.name : taskTitle(run)
  const verification = verificationSummary(run)
  const tavilyArticleFailed =
    run.status === 'failed' &&
    run.nodes.read?.status === 'failed' &&
    run.definition.nodes.some(
      (n) =>
        n.id === 'read' &&
        n.executor === 'agent' &&
        agentConfigSchema.safeParse(n.config).data?.webProvider === 'tavily',
    )
  const webpageFailed =
    run.status === 'failed' &&
    run.definition.nodes.some(
      (definition) =>
        run.nodes[definition.id]?.status === 'failed' &&
        (definition.executor === 'read-webpage' ||
          (definition.executor === 'agent' &&
            z
              .object({ tool: z.literal('read-webpage') })
              .safeParse(run.nodes[definition.id]?.failure?.detail).success)),
    )
  const confirmAction = async () => {
    if (confirm === 'rerun') {
      const next = await runs.startDraft(validateDocument({ ...doc, version: 0 }), run.input)
      navigate('/runs/' + next.id)
    }
    setConfirm(null)
  }
  const resultCheck = checkReconcileOutput(
    result,
    requiredBindings,
    run.definition.nodes.find((node) => node.id === selected),
  )
  return (
    <Tabs
      value={view}
      onValueChange={(key) => {
        const next = key as typeof view
        setView(next)
        if (next === 'result') setSelected('')
      }}
      activationMode="manual"
      className="flex min-h-full min-w-0 flex-col gap-0 lg:h-full"
    >
      <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-3 border-b bg-card px-5 py-2">
        <Link aria-label="返回执行记录" to="/runs" className="rounded-md border p-1.5">
          <ArrowLeft size={16} />
        </Link>
        <h1 className="text-base font-semibold">运行详情</h1>
        {(webpageFailed || tavilyArticleFailed) && (
          <Button variant="default" size="sm" onClick={() => setFallback(true)}>
            粘贴原文重试
          </Button>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {terminal && (
            <>
              <Button
                size="sm"
                variant={webpageFailed || tavilyArticleFailed ? 'outline' : 'default'}
                disabled={busy || !canDeleteRun(run)}
                onClick={() => setConfirm('rerun')}
              >
                <RefreshCw size={14} /> 重新运行
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void action(async () => {
                    const saved = await workflows.save(copyDocument(doc))
                    navigate('/workflows/' + saved.definition.id)
                  })
                }
              >
                <Copy size={14} /> 复制工作流
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="border-destructive/20 bg-destructive/5 text-destructive hover:text-destructive"
                disabled={busy || !canDeleteRun(run)}
                onClick={() => setConfirm('delete')}
              >
                <Trash2 size={14} /> 删除
              </Button>
            </>
          )}
          {!terminal && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !['running', 'waiting_approval', 'pending'].includes(run.status)}
                onClick={() => void action(() => runs.control(id, 'pause'))}
              >
                <Pause size={15} /> 暂停
              </Button>
              <Button
                size="sm"
                variant={run.status === 'paused' ? 'default' : 'outline'}
                disabled={busy || !['paused', 'waiting_approval', 'pending'].includes(run.status)}
                onClick={() => void action(() => runs.control(id, 'resume'))}
              >
                <Play size={15} /> 恢复
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy || run.cancelRequested}
                onClick={() => void action(() => runs.control(id, 'cancel'))}
              >
                <Square size={15} /> 取消
              </Button>
            </>
          )}
        </div>
      </div>
      <section className="m-4 grid shrink-0 gap-3 rounded-xl border bg-muted/30 p-4 xl:grid-cols-[minmax(0,1fr)_auto]">
        <div className="flex min-w-0 items-start gap-3">
          <div className="grid size-12 shrink-0 place-items-center rounded-lg bg-muted text-primary">
            <FolderOpen size={24} />
          </div>
          <div className="min-w-0 space-y-2">
            <h2 className="truncate text-base font-semibold" title={rawInput}>
              {title}
            </h2>
            {urlText && (
              <p className="truncate text-xs text-blue-700 dark:text-blue-300">{urlText}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Badge variant="secondary">{doc.name}</Badge>
              <Badge
                variant="outline"
                data-testid="run-status"
                className={
                  'rounded-md px-2 py-1 text-xs font-medium ' +
                  (run.status === 'succeeded'
                    ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : run.status === 'failed'
                      ? 'border-destructive/30 text-destructive'
                      : run.status === 'waiting_approval' || run.status === 'uncertain'
                        ? 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                        : 'bg-card text-foreground')
                }
              >
                {runLabels[run.status]}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              开始时间：{startedAtLabel(run.createdAt)} ·{' '}
              {doc.version > 0 ? 'v' + doc.version : '冻结快照'}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(
            [
              ['总耗时', durationLabel(run), Clock],
              [
                '总 Token',
                usage.totalTokens === null
                  ? '未知'
                  : usage.totalTokens.toLocaleString() + (usage.partial ? '＊' : ''),
                Layers3,
              ],
              ['业务节点', String(business.length || timeline.length), GitBranch],
              ['质量验收', verification.label, ShieldCheck],
            ] as const
          ).map(([label, value, Icon]) => (
            <div
              key={label}
              className="flex min-w-20 flex-col items-center justify-center gap-1 rounded-lg border bg-card px-3 py-2.5"
            >
              <Icon size={17} className="text-muted-foreground" />
              <span className="text-xs text-muted-foreground">{label}</span>
              <strong
                className={
                  'text-base ' +
                  (label === '质量验收'
                    ? verification.label === '验收通过'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : verification.rejected || verification.abnormal
                        ? 'text-destructive'
                        : 'text-foreground'
                    : '')
                }
              >
                <span data-testid={label === '质量验收' ? 'verification-status' : undefined}>
                  {value}
                </span>
              </strong>
              {label === '质量验收' && verification.total + verification.skipped > 0 && (
                <span
                  data-testid="verification-progress"
                  className="text-[10px] text-muted-foreground text-center"
                >
                  已通过 {verification.passed}/{verification.total} 个
                  {verification.skipped ? ' · 未激活 ' + verification.skipped : ''}
                </span>
              )}
            </div>
          ))}
        </div>
      </section>
      {error && (
        <div role="alert" className="border-b bg-card p-2 text-xs text-destructive">
          {error}
        </div>
      )}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-4">
        <TabsList variant="line" className="h-auto rounded-none px-0 py-0" aria-label="运行视图">
          {(
            [
              ['timeline', '时间线', List],
              ['dag', 'DAG 流程', GitBranch],
              ['result', '运行结果', FileText],
            ] as const
          ).map(([key, label, Icon]) => (
            <TabsTrigger key={key} value={key} className="h-9 rounded-none px-3 text-xs">
              <Icon size={15} />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
          {connection === 'connected' ? (
            <Wifi size={14} className="text-emerald-700 dark:text-emerald-400" />
          ) : (
            <WifiOff size={14} />
          )}
          {connection === 'connected'
            ? '实时连接'
            : connection === 'connecting'
              ? '连接中'
              : '正在重连'}
        </span>
      </div>
      <TabsContent
        value={view}
        className={
          'grid min-h-0 min-w-0 flex-1 lg:overflow-hidden ' +
          (view === 'result'
            ? 'grid-cols-1'
            : view === 'dag'
              ? 'grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(360px,35%)]'
              : 'grid-cols-1 lg:grid-cols-[minmax(280px,44%)_minmax(0,1fr)]')
        }
      >
        {view === 'dag' && (
          <div className="relative min-h-80 border-b lg:border-r lg:border-b-0">
            <WorkflowCanvas readonly flow={flow} onSelect={selectNode} />
          </div>
        )}
        {view === 'timeline' && (
          <section className="overflow-auto border-b bg-card p-4 lg:border-b-0 lg:border-r">
            <h2 className="mb-4 text-sm font-semibold">执行时间线</h2>
            <div className="space-y-3 border-l-2 border-border pl-4">
              {timeline.map(({ node, startedAt, parallel }) => {
                const Icon =
                  node.status === 'succeeded'
                    ? CheckCircle2
                    : ['failed', 'uncertain', 'waiting_approval'].includes(node.status)
                      ? CircleAlert
                      : Clock
                const isCollapsed = collapsed.includes(node.id)
                const duration = nodeDuration(node)
                const tokens =
                  node.attempts > 0
                    ? reportUsage(node.output ?? node.failure?.detail)?.totalTokens
                    : undefined
                const upstream = Object.entries(node.input?.upstream ?? {})
                  .filter(([, output]) => output !== node.input?.input)
                  .slice(0, 2)
                  .map(
                    ([key, output]) =>
                      (doc.meta[key]?.title ?? key) + '：' + briefValue(output, 65),
                  )
                return (
                  <article
                    key={node.id}
                    className={
                      'relative rounded-lg border bg-background p-2.5 ' +
                      (selected === node.id
                        ? 'border-ring ring-1 ring-ring/35'
                        : node.status === 'running'
                          ? 'border-blue-500/60 bg-blue-500/5'
                          : '')
                    }
                  >
                    <Icon
                      size={18}
                      className={
                        'absolute -left-7 top-3 rounded-full bg-card ' +
                        statusInfo[node.status].className
                      }
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        data-node-id={node.id}
                        aria-label={
                          (doc.meta[node.id]?.title ?? node.id) +
                          ' ' +
                          statusInfo[node.status].label
                        }
                        aria-pressed={selected === node.id}
                        onClick={() => selectNode(node.id)}
                        className={
                          'min-w-0 flex-1 truncate text-left text-xs font-semibold hover:underline ' +
                          (selected === node.id ? 'text-primary' : 'text-foreground')
                        }
                      >
                        {doc.meta[node.id]?.title ?? node.id}
                      </button>
                      {duration !== null && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px]">
                          {(duration / 1000).toFixed(2)}s
                        </span>
                      )}
                      {tokens !== undefined && tokens !== null && (
                        <span className="text-[11px] text-muted-foreground">
                          {tokens.toLocaleString()} tokens
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={isCollapsed ? '展开节点摘要' : '折叠节点摘要'}
                        aria-expanded={!isCollapsed}
                        className="rounded p-1 hover:bg-muted"
                        onClick={() =>
                          setCollapsed((previous) =>
                            isCollapsed
                              ? previous.filter((key) => key !== node.id)
                              : [...previous, node.id],
                          )
                        }
                      >
                        <ChevronDown size={14} className={isCollapsed ? '' : 'rotate-180'} />
                      </button>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                      <span className={statusInfo[node.status].className}>
                        {statusInfo[node.status].label}
                      </span>
                      {startedAt !== undefined && (
                        <span>{new Date(startedAt).toLocaleTimeString()}</span>
                      )}
                      {parallel && <span className="rounded bg-muted px-1">并行</span>}
                    </div>
                    {!isCollapsed && (
                      <div className="mt-2 space-y-2 rounded-md bg-muted/50 p-2 text-xs">
                        <p className="break-words">
                          <span className="font-medium">输入：</span>
                          {node.input === undefined ? '未记录' : briefValue(node.input.input)}
                        </p>
                        {upstream.length > 0 && (
                          <p className="break-words text-muted-foreground">
                            上游：{upstream.join('；')}
                          </p>
                        )}
                        <p className="break-words">
                          <span className="font-medium">输出：</span>
                          {node.output === undefined
                            ? node.failure?.detail &&
                              verificationSchema.safeParse(node.failure.detail).success
                              ? briefValue(node.failure.detail)
                              : (node.error ?? '未记录')
                            : briefValue(node.output)}
                        </p>
                        {node.failure && (
                          <p className="text-destructive">{failureLabel(node.failure)}</p>
                        )}
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
            <Collapsible className="mt-5 rounded-lg border">
              <CollapsibleTrigger className="p-3 text-xs font-medium">
                完整执行事件
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <div className="max-h-80 overflow-auto">
                  <RunLogPanel events={events} />
                </div>
              </CollapsibleContent>
            </Collapsible>
          </section>
        )}
        <aside ref={aside} className="min-w-0 bg-card p-4 sm:p-5 lg:overflow-auto">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold">{selected ? '节点详情' : '最终结果'}</h2>
            {selected && (
              <Button variant="ghost" size="sm" onClick={() => setSelected('')}>
                任务结果
              </Button>
            )}
          </div>
          {attention.length > 0 && (
            <div className="mb-3 rounded border border-amber-500/40 bg-amber-500/5 p-2 space-y-2">
              <p className="text-xs font-semibold">需要处理</p>
              {attention.map((node) => (
                <Button
                  key={node.id}
                  size="sm"
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    setView('timeline')
                    selectNode(node.id)
                  }}
                >
                  {doc.meta[node.id]?.title ?? node.id} · {statusInfo[node.status].label}
                </Button>
              ))}
            </div>
          )}
          {run.rework && (
            <div className="mb-3 rounded border p-2 text-xs space-y-1">
              <p>
                返工第 {run.rework.round} 轮 · {run.rework.automatic ? '自动' : '人工'} ·{' '}
                {run.rework.target}
              </p>
              <p>反馈：{run.rework.feedback}</p>
              <p>复用节点：{run.rework.reused.join('、')}</p>
              <Link className="text-primary" to={'/runs/' + run.rework.parentId}>
                查看上一版及验收结果
              </Link>
            </div>
          )}
          {terminal && run.status !== 'cancelled' && (
            <div className="mb-3 space-y-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void action(async () =>
                    setChildren({ parent: id, children: await runs.lineage(id) }),
                  )
                }
              >
                查看返工记录
              </Button>
              {children.length > 1 && (
                <p className="text-xs text-muted-foreground">
                  完整谱系 {children.length} 个版本 · 已报告 Token 合计{' '}
                  {children.some(
                    (c) => c.usage?.totalTokens !== null && c.usage?.totalTokens !== undefined,
                  )
                    ? children
                        .reduce((sum, c) => sum + (c.usage?.totalTokens ?? 0), 0)
                        .toLocaleString()
                    : '未知'}
                  {children.some((c) => !c.usage || c.usage.partial) ? '（部分未知）' : ''}
                  （不是硬预算）
                </p>
              )}
              {children
                .filter((child) => child.id !== id)
                .map((child) => (
                  <Link
                    key={child.id}
                    className="block text-xs text-primary"
                    to={'/runs/' + child.id}
                  >
                    {child.round === 0 ? '原始运行' : '返工第 ' + child.round + ' 轮'} ·{' '}
                    {runLabels[child.status as keyof typeof runLabels] ?? child.status}
                  </Link>
                ))}
            </div>
          )}
          {terminal &&
            run.status !== 'cancelled' &&
            def?.executor &&
            ['agent', 'verify', 'task', 'script', 'condition'].includes(def.executor) && (
              <div className="mb-3 rounded border p-2 space-y-2">
                {reworkPlan?.allowed ? (
                  <>
                    <p className="text-xs font-semibold">
                      返工第 {reworkPlan.round} 轮 ·{' '}
                      {def.executor === 'agent' ? '带反馈返工' : '按原配置重执行'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      复用：
                      {reworkPlan.reused.map((key) => doc.meta[key]?.title ?? key).join('、') ||
                        '无'}{' '}
                      · 重新执行：
                      {reworkPlan.rerun.map((key) => doc.meta[key]?.title ?? key).join('、')}
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {reworkPlan?.reason ?? '正在检查可安全重执行的范围…'}
                  </p>
                )}
                <label className="block text-xs">
                  人工反馈 / 重执行依据
                  <Textarea
                    aria-label="返工反馈"
                    className="w-full rounded border p-2"
                    maxLength={4000}
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                  />
                </label>
                <Button
                  disabled={busy || !feedback.trim() || !reworkPlan?.allowed}
                  size="sm"
                  onClick={() =>
                    void action(async () => {
                      const child = await runs.rework(id, selected, feedback)
                      navigate('/runs/' + child.id)
                    })
                  }
                >
                  重新执行该节点及下游
                </Button>
                <p className="text-xs text-muted-foreground">
                  将产生新运行，原结果、验收及审批历史不变。只有 Agent
                  消费反馈；其它节点保留依据并使用原配置重新执行，Judge 将再次调用模型。
                </p>
              </div>
            )}
          {node && def ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-medium">{meta?.title ?? selected}</h3>
                {view === 'dag' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const pos = doc.layout.nodes[selected]
                      if (pos) void setCenter(pos.x + 108, pos.y + 46, { zoom: 0.9, duration: 250 })
                    }}
                  >
                    定位
                  </Button>
                )}
                <span className={'text-xs ' + statusInfo[node.status].className}>
                  {statusInfo[node.status].label}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {node.attempts} 次执行尝试 · 节点耗时{' '}
                {nodeDuration(node) === null
                  ? node.status === 'running'
                    ? '运行中'
                    : '未记录'
                  : ((nodeDuration(node) ?? 0) / 1000).toFixed(2) + ' s'}
              </p>
              {node.error && (
                <p className="rounded-md border border-destructive/50 p-2 text-sm text-destructive">
                  {node.failure && <strong className="block">{failureLabel(node.failure)}</strong>}
                  {node.error}
                  {failureAdvice(node.failure) && (
                    <span className="mt-1 block text-xs">{failureAdvice(node.failure)}</span>
                  )}
                </p>
              )}
              {node.failure?.detail !== undefined && (
                <div className="space-y-2">
                  <VerificationView value={node.failure.detail} />
                  {reportUsage(node.failure.detail) && (
                    <UsageView usage={reportUsage(node.failure.detail)!} />
                  )}
                </div>
              )}
              {run.rework?.reused.includes(selected) && (
                <p className="rounded border p-2 text-xs text-muted-foreground">
                  复用上一版本冻结产物，未实际执行；不计入本轮 Token 消耗。
                </p>
              )}
              {node.status === 'waiting_approval' && (
                <div className="space-y-2 rounded-md border border-amber-500/50 p-3">
                  <div className="flex gap-2 text-sm font-semibold text-amber-700 dark:text-amber-400">
                    <ShieldCheck size={17} />
                    等待人工审批
                  </div>
                  <div className="flex gap-2">
                    <Button
                      disabled={busy}
                      size="sm"
                      variant="outline"
                      className="border-amber-500/50 text-amber-700 dark:text-amber-400"
                      onClick={() => void action(() => runs.approve(id, selected, true))}
                    >
                      批准
                    </Button>
                    <Button
                      disabled={busy}
                      size="sm"
                      variant="destructive"
                      onClick={() => void action(() => runs.approve(id, selected, false))}
                    >
                      拒绝
                    </Button>
                  </div>
                </div>
              )}
              {node.status === 'uncertain' && (
                <div className="space-y-2 rounded-md border border-amber-500/50 p-3">
                  <h3 className="text-sm font-semibold text-amber-700 dark:text-amber-400">
                    核实外部执行结果
                  </h3>
                  <Input
                    aria-label="核实依据"
                    placeholder="填写核实依据"
                    className="w-full rounded border p-2 text-xs"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <Textarea
                    aria-label="核实输出"
                    placeholder='填写实际 JSON 输出；Agent 例如 {"text":"..."}'
                    className="w-full rounded border p-2 font-mono text-xs"
                    value={result}
                    onChange={(e) => setResult(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    {requiredBindings.length
                      ? '下游依赖字段：' +
                        formatPaths(requiredBindings) +
                        '；仅在实际拿到该节点产物时确认成功。'
                      : '仅在实际拿到该节点产物时确认成功；否则选择授权一次重试或确认失败。'}
                  </p>
                  {!resultCheck.ok && result.trim() && (
                    <p className="text-xs text-destructive" role="alert">
                      {resultCheck.message}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={busy || !reason.trim() || !resultCheck.ok}
                      onClick={() => {
                        if (!resultCheck.ok) return
                        void action(() =>
                          runs.reconcile(id, selected, {
                            action: 'succeeded',
                            reason,
                            output: resultCheck.value,
                          }),
                        )
                      }}
                    >
                      确认成功
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || !reason.trim()}
                      onClick={() =>
                        void action(() =>
                          runs.reconcile(id, selected, {
                            action: 'failed',
                            reason,
                            error: '人工核实失败',
                          }),
                        )
                      }
                    >
                      确认失败
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy || !reason.trim() || run.cancelRequested}
                      onClick={() =>
                        void action(() => runs.reconcile(id, selected, { action: 'retry', reason }))
                      }
                    >
                      授权一次重试
                    </Button>
                  </div>
                </div>
              )}
              <JsonView title="实际输入" value={node.input} />
              <OutputView
                key={selected}
                title="输出 / 产物"
                value={node.output}
                verification={def.executor === 'verify'}
              />
              <ToolResultView
                value={node.output ?? node.failure?.detail}
                config={def?.executor === 'agent' ? def.config : undefined}
              />
              {node.failure?.detail &&
                typeof node.failure.detail === 'object' &&
                'model' in node.failure.detail && (
                  <p className="text-xs">模型：{String(node.failure.detail.model)}</p>
                )}
              <JsonView title="节点配置" value={def.config} />
              <JsonView title="执行尝试" value={node.attemptHistory} />
              <div className="max-h-60 overflow-auto border rounded-md">
                <RunLogPanel events={events} nodeId={selected} />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {run.status === 'succeeded' && (
                <section className="space-y-3">
                  <h3 className="font-semibold">任务结果</h3>
                  {artifacts.primary.map((item) => (
                    <OutputView
                      key={item.key}
                      title={doc.meta[item.nodeId]?.title ?? item.nodeId}
                      value={item.value}
                      verification={item.verification}
                    />
                  ))}
                  {artifacts.secondary
                    .filter((item) => item.verification)
                    .map((item) => (
                      <OutputView
                        key={item.key}
                        title={doc.meta[item.nodeId]?.title ?? item.nodeId}
                        value={item.value}
                        verification
                      />
                    ))}
                  {artifacts.secondary.some((item) => !item.verification) && (
                    <section className="rounded border p-2 space-y-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-expanded={showSecondary}
                        onClick={() => setShowSecondary((value) => !value)}
                      >
                        {showSecondary ? '折叠' : '展开'}中间产物及审批记录
                      </Button>
                      {showSecondary &&
                        artifacts.secondary
                          .filter((item) => !item.verification)
                          .map((item) => (
                            <OutputView
                              key={item.key}
                              title={doc.meta[item.nodeId]?.title ?? item.nodeId}
                              value={item.value}
                            />
                          ))}
                    </section>
                  )}
                </section>
              )}
              {usage.attempts > 0 && (
                <section className="space-y-2">
                  <h3 className="text-xs font-semibold">实际 Token Usage 汇总</h3>
                  <UsageView usage={usage} />
                  {usage.partial && (
                    <p className="text-xs text-muted-foreground">
                      部分请求用量未知，显示已报告的合计。
                    </p>
                  )}
                </section>
              )}
              <section aria-label="产物管理" className="space-y-2">
                <h3 className="text-xs font-semibold">实际产物</h3>
                {run.definition.nodes
                  .filter(
                    (def) => def.executor === 'agent' && run.nodes[def.id]?.output !== undefined,
                  )
                  .map((def) => (
                    <div
                      key={def.id}
                      className="flex items-center justify-between gap-2 border rounded p-2"
                    >
                      <button
                        className="text-xs text-primary text-left"
                        onClick={() => {
                          selectNode(def.id)
                          if (view === 'result') setView('timeline')
                        }}
                      >
                        {doc.meta[def.id]?.title ?? def.id}
                      </button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          downloadArtifact(
                            doc.meta[def.id]?.title ?? def.id,
                            run.nodes[def.id]?.output,
                          )
                        }
                      >
                        下载
                      </Button>
                    </div>
                  ))}
              </section>
              {Object.values(run.nodes)
                .filter((n) => n.status === 'failed')
                .map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className="w-full rounded-lg border border-destructive/40 p-3 text-left text-xs"
                    onClick={() => {
                      selectNode(n.id)
                      if (view === 'result') setView('timeline')
                    }}
                  >
                    <strong className="text-destructive">
                      {doc.meta[n.id]?.title ?? n.id} · {failureLabel(n.failure)}
                    </strong>
                    <p className="mt-1 text-muted-foreground">{n.error}</p>
                  </button>
                ))}
              <p className="text-sm text-muted-foreground">
                选择时间线或画布节点查看实际输入、输出和审批。
              </p>
            </div>
          )}
        </aside>
      </TabsContent>
      {fallback && (
        <TaskInputDialog
          title={tavilyArticleFailed ? '使用网页分析模板处理手动原文（新运行）' : doc.name}
          open={fallback}
          onOpenChange={setFallback}
          webpage
          manualFirst
          initialUrl={urlText ?? ''}
          initialTask={typeof run.input === 'string' && rawInput !== urlText ? run.input : ''}
          onRun={async (input) => {
            const next = tavilyArticleFailed
              ? await runs.startTemplate('knowledge', input)
              : await runs.startDraft(validateDocument({ ...doc, version: 0 }), input)
            navigate('/runs/' + next.id)
          }}
        />
      )}
      {confirm === 'delete' && (
        <RunDeleteDialog
          ids={[id]}
          onClose={() => setConfirm(null)}
          onError={useRunStore.getState().setError}
          onDeleted={() => navigate('/runs')}
        />
      )}
      <Dialog
        open={confirm === 'rerun'}
        onOpenChange={(open) => {
          if (!busy && !open) setConfirm(null)
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogTitle>重新运行工作流？</DialogTitle>
          <DialogDescription>
            将用原始任务输入和冻结工作流创建一次新运行，模型调用可能产生费用。
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(null)}>
              取消
            </Button>
            <Button variant="default" disabled={busy} onClick={() => void action(confirmAction)}>
              确认运行
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}

export function RunDetail() {
  const { id } = useParams()
  return (
    <ReactFlowProvider key={id}>
      <RunDetailContent key={id} />
    </ReactFlowProvider>
  )
}
