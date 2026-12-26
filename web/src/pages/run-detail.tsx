import { useReactFlow } from '@xyflow/react'
import { useMemo, useState, useEffect } from 'react'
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
} from 'lucide-react'
import { z } from 'zod'
import { Button } from '../components/ui/button.tsx'
import { ReactFlowProvider, WorkflowCanvas } from '../components/workflow/workflow-canvas.tsx'
import { RunLogPanel } from '../components/workflow/run-log-panel.tsx'
import { useWorkflowEvents } from '../hooks/use-workflow-events.ts'
import { useRunStore } from '../stores/run-store.ts'
import { runs } from '../api/runs.ts'
import { runDocument, runFlow, runLabels, elapsed } from '../lib/run-view.ts'
import {
  failureLabels,
  nodeDuration,
  reportUsage,
  runUsage,
  verificationSchema,
  type Usage,
} from '../lib/run-metrics.ts'
import {
  ContentView as JsonView,
  ContentActions,
  downloadArtifact,
} from '../components/workflow/run-content.tsx'
import { timelineNodes } from '../lib/run-view.ts'
import { statusInfo } from '../nodes/registry.tsx'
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
        <span className={report.passed ? 'text-emerald-600' : 'text-destructive'}>
          {report.passed ? '通过' : '未通过'}
        </span>
      </div>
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
function ToolResultView({ value }: { value: unknown }) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('toolResults' in value) ||
    !Array.isArray(value.toolResults) ||
    !value.toolResults.length
  )
    return null
  return <JsonView title="实际工具调用与结果" value={value.toolResults} />
}
function OutputView({ title, value }: { title: string; value: unknown }) {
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
  if (verificationSchema.safeParse(value).success)
    return (
      <div className="space-y-2">
        <VerificationView value={value} />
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
      <JsonView title={title} value={text ?? value} raw={value} />
      <ContentActions name={title} value={value} />
      {value !== null &&
        typeof value === 'object' &&
        'structured' in value &&
        value.structured !== undefined && <JsonView title="结构化字段" value={value.structured} />}
      {usage && <UsageView usage={usage} />}
      {value !== null &&
        typeof value === 'object' &&
        'nativeSearch' in value &&
        value.nativeSearch !== null &&
        typeof value.nativeSearch === 'object' &&
        'count' in value.nativeSearch && (
          <p className="text-xs text-muted-foreground">
            模型原生联网：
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
    children: { id: string; status: string }[]
  }>({ parent: '', children: [] })
  const children = childResult.parent === id ? childResult.children : []
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    setFeedback('')
  }, [id])
  useWorkflowEvents(id)
  const run = useRunStore((s) => s.run),
    events = useRunStore((s) => s.events),
    connection = useRunStore((s) => s.connection),
    error = useRunStore((s) => s.error)
  const [selected, setSelected] = useState(''),
    [busy, setBusy] = useState(false),
    [reason, setReason] = useState(''),
    [result, setResult] = useState('null')
  const flow = useMemo(() => (run ? runFlow(run, events) : undefined), [run, events])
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
  const timeline = timelineNodes(run, events)
  const usage = runUsage(run)
  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-3 border-b bg-card px-4 py-2">
        <Link aria-label="返回执行记录" to="/runs">
          <ArrowLeft size={19} />
        </Link>
        <span className="font-semibold">{doc.name}</span>
        <span data-testid="run-status" className="rounded-md bg-muted px-2 py-1 text-xs">
          {runLabels[run.status]}
        </span>
        <span className="hidden text-xs text-muted-foreground sm:block">
          {doc.version > 0 ? 'v' + doc.version : '冻结快照'} · {(elapsed(run) / 1000).toFixed(2)} s
        </span>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground sm:ml-auto">
          {connection === 'connected' ? (
            <Wifi size={15} className="text-emerald-500" />
          ) : (
            <WifiOff size={15} />
          )}
          <span>
            {connection === 'connected'
              ? '实时连接'
              : connection === 'connecting'
                ? '连接中'
                : '正在重连'}
          </span>
          {!terminal && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !['running', 'waiting_approval', 'pending'].includes(run.status)}
                onClick={() => void action(() => runs.control(id, 'pause'))}
              >
                <Pause size={15} />
                暂停
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !['paused', 'waiting_approval', 'pending'].includes(run.status)}
                onClick={() => void action(() => runs.control(id, 'resume'))}
              >
                <Play size={15} />
                恢复
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy || run.cancelRequested}
                onClick={() => void action(() => runs.control(id, 'cancel'))}
              >
                <Square size={15} />
                取消
              </Button>
            </>
          )}
        </div>
      </div>
      {error && (
        <div role="alert" className="border-b bg-card p-2 text-xs text-destructive">
          {error}
        </div>
      )}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-4 py-2">
        {(
          [
            ['timeline', '时间线', List],
            ['dag', 'DAG 流程', GitBranch],
            ['result', '运行结果', FileText],
          ] as const
        ).map(([key, label, Icon]) => (
          <Button
            key={key}
            variant={view === key ? 'secondary' : 'ghost'}
            size="sm"
            aria-pressed={view === key}
            onClick={() => {
              setView(key)
              if (key === 'result') setSelected('')
            }}
          >
            <Icon />
            {label}
          </Button>
        ))}
        <span className="ml-auto text-xs text-muted-foreground">
          {Object.values(run.nodes).filter((node) => node.status === 'succeeded').length} /{' '}
          {run.definition.nodes.length} 节点成功
        </span>
      </div>
      <div
        className={
          'grid min-h-0 flex-1 overflow-auto lg:overflow-hidden ' +
          (view === 'result'
            ? 'grid-cols-1'
            : view === 'dag'
              ? 'grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(360px,35%)]'
              : 'grid-cols-1 lg:grid-cols-[minmax(280px,34%)_minmax(0,1fr)]')
        }
      >
        {view === 'dag' && (
          <div className="relative min-h-80 border-b lg:border-r lg:border-b-0">
            <WorkflowCanvas readonly flow={flow} onSelect={setSelected} />
          </div>
        )}
        {view === 'timeline' && (
          <section className="overflow-auto border-b bg-card p-5 lg:border-b-0 lg:border-r">
            <h2 className="font-semibold">执行时间线</h2>
            <p className="mt-1 mb-5 text-xs text-muted-foreground">
              按真实执行时间排列，重叠时间标记为并行；待执行节点列于末尾。
            </p>
            <div className="space-y-1 border-l-2 pl-3">
              {timeline.map(({ node, startedAt, parallel }) => {
                const Icon =
                  node.status === 'succeeded'
                    ? CheckCircle2
                    : ['failed', 'uncertain', 'waiting_approval'].includes(node.status)
                      ? CircleAlert
                      : Clock
                return (
                  <button
                    key={node.id}
                    data-node-id={node.id}
                    aria-label={
                      (doc.meta[node.id]?.title ?? node.id) + ' ' + statusInfo[node.status].label
                    }
                    onClick={() => setSelected(node.id)}
                    className={
                      'relative flex w-full items-start gap-3 rounded-lg p-3 text-left transition hover:bg-muted ' +
                      (selected === node.id ? 'bg-muted ring-1 ring-ring' : '')
                    }
                  >
                    <Icon
                      size={18}
                      className={'mt-0.5 shrink-0 ' + statusInfo[node.status].className}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium">
                        {doc.meta[node.id]?.title ?? node.id}
                      </p>
                      <p className="mt-1 flex flex-wrap gap-2 text-xs text-muted-foreground">
                        <span className={statusInfo[node.status].className}>
                          {statusInfo[node.status].label}
                        </span>
                        {startedAt !== undefined && (
                          <span>{new Date(startedAt).toLocaleTimeString()}</span>
                        )}
                        {parallel && <span className="rounded bg-muted px-1">并行</span>}
                        {nodeDuration(node) !== null && (
                          <span>{((nodeDuration(node) ?? 0) / 1000).toFixed(2)} s</span>
                        )}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
            <details className="mt-5 rounded-lg border">
              <summary className="cursor-pointer p-3 text-xs font-medium">完整执行事件</summary>
              <div className="max-h-80 overflow-auto">
                <RunLogPanel events={events} />
              </div>
            </details>
          </section>
        )}
        <aside className="min-w-0 overflow-auto bg-card p-5 sm:p-7">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold">{selected ? '节点详情' : '运行结果'}</h2>
            {selected && (
              <Button variant="ghost" size="sm" onClick={() => setSelected('')}>
                任务结果
              </Button>
            )}
          </div>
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
                    setChildren({ parent: id, children: await runs.children(id) }),
                  )
                }
              >
                查看返工记录
              </Button>
              {children.map((child) => (
                <Link
                  key={child.id}
                  className="block text-xs text-primary"
                  to={'/runs/' + child.id}
                >
                  后续返工 · {runLabels[child.status as keyof typeof runLabels] ?? child.status}
                </Link>
              ))}
            </div>
          )}
          {terminal &&
            run.status !== 'cancelled' &&
            def?.executor &&
            ['agent', 'verify', 'task', 'script', 'condition'].includes(def.executor) && (
              <div className="mb-3 rounded border p-2 space-y-2">
                <label className="block text-xs">
                  人工反馈 / 重执行依据
                  <textarea
                    aria-label="返工反馈"
                    className="w-full rounded border p-2"
                    maxLength={4000}
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                  />
                </label>
                <Button
                  disabled={busy || !feedback.trim()}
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
                  {node.failure && (
                    <strong className="block">
                      {failureLabels[node.failure.code] ?? node.failure.code}
                    </strong>
                  )}
                  {node.error}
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
              <JsonView title="实际输入" value={node.input} />
              <OutputView title="输出 / 产物" value={node.output} />
              {node.output !== undefined && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => downloadArtifact(meta?.title ?? selected, node.output)}
                >
                  下载实际产物
                </Button>
              )}
              <ToolResultView value={node.output ?? node.failure?.detail} />
              {node.failure?.detail &&
                typeof node.failure.detail === 'object' &&
                'model' in node.failure.detail && (
                  <p className="text-xs">模型：{String(node.failure.detail.model)}</p>
                )}
              <JsonView title="节点配置" value={def.config} />
              <JsonView title="执行尝试" value={node.attemptHistory} />
              {node.status === 'waiting_approval' && (
                <div className="space-y-2 rounded-md border border-amber-500/50 p-3">
                  <div className="flex gap-2 text-sm font-semibold text-amber-600">
                    <ShieldCheck size={17} />
                    等待人工审批
                  </div>
                  <div className="flex gap-2">
                    <Button
                      disabled={busy}
                      size="sm"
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
                  <h3 className="text-sm font-semibold text-amber-600">核实外部执行结果</h3>
                  <input
                    aria-label="核实依据"
                    placeholder="填写核实依据"
                    className="w-full rounded border p-2 text-xs"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <textarea
                    aria-label="核实输出"
                    className="w-full rounded border p-2 font-mono text-xs"
                    value={result}
                    onChange={(e) => setResult(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={busy || !reason.trim()}
                      onClick={() =>
                        void action(() =>
                          runs.reconcile(id, selected, {
                            action: 'succeeded',
                            reason,
                            output: z.json().parse(JSON.parse(result)),
                          }),
                        )
                      }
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
              <div className="max-h-60 overflow-auto border rounded-md">
                <RunLogPanel events={events} nodeId={selected} />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {run.status === 'succeeded' && (
                <section className="space-y-3">
                  <h3 className="font-semibold">任务结果</h3>
                  {run.definition.nodes
                    .filter((n) => n.executor === 'end' && run.nodes[n.id]?.status === 'succeeded')
                    .flatMap((n) => {
                      const output = run.nodes[n.id]?.output
                      return output && typeof output === 'object' && !Array.isArray(output)
                        ? Object.entries(output)
                            .sort(
                              ([, a], [, b]) =>
                                Number(verificationSchema.safeParse(a).success) -
                                Number(verificationSchema.safeParse(b).success),
                            )
                            .map(([key, value]) => (
                              <OutputView
                                key={n.id + key}
                                title={doc.meta[key]?.title ?? key}
                                value={value}
                              />
                            ))
                        : [
                            <OutputView
                              key={n.id}
                              title={doc.meta[n.id]?.title ?? n.id}
                              value={output}
                            />,
                          ]
                    })}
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
                          setSelected(def.id)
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
                      setSelected(n.id)
                      if (view === 'result') setView('timeline')
                    }}
                  >
                    <strong className="text-destructive">
                      {doc.meta[n.id]?.title ?? n.id} ·{' '}
                      {n.failure ? (failureLabels[n.failure.code] ?? n.failure.code) : '执行失败'}
                    </strong>
                    <p className="mt-1 text-muted-foreground">{n.error}</p>
                  </button>
                ))}
              <p className="text-sm text-muted-foreground">
                选择时间线或画布节点查看实际输入、输出和审批。
              </p>
              {Object.values(run.nodes)
                .filter((n) => n.status === 'waiting_approval' || n.status === 'uncertain')
                .map((n) => (
                  <Button
                    key={n.id}
                    variant="outline"
                    className="w-full"
                    onClick={() => {
                      setSelected(n.id)
                      if (view === 'result') setView('timeline')
                      const pos = doc.layout.nodes[n.id]
                      if (view === 'dag' && pos)
                        void setCenter(pos.x + 108, pos.y + 46, { zoom: 0.9, duration: 250 })
                    }}
                  >
                    {doc.meta[n.id]?.title ?? n.id} · {statusInfo[n.status].label}
                  </Button>
                ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

export function RunDetail() {
  return (
    <ReactFlowProvider>
      <RunDetailContent />
    </ReactFlowProvider>
  )
}
