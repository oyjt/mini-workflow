import { useState } from 'react'
import { ChevronDown, RefreshCw } from 'lucide-react'
import { agentConfigSchema } from '../../../../studio/agent.ts'
import { formatPaths } from '../../../../studio/reconcile.ts'
import type {
  NodeRun,
  ParsedNode,
  ReconciliationDecision,
  WorkflowRun,
} from '../../../../src/types.ts'
import { checkReconcileOutput, requiredPaths } from '../../lib/reconcile-output.ts'
import { Button } from '../ui/button.tsx'
import { Input } from '../ui/input.tsx'
import { Textarea } from '../ui/textarea.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../ui/collapsible.tsx'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '../ui/alert-dialog.tsx'

/** 重试和失败是操作员的处理决定，不是对外部执行结果的证明。 */
export function ReconcilePanel({
  run,
  node,
  definition,
  title,
  busy,
  onDecision,
}: {
  run: WorkflowRun
  node: NodeRun
  definition: ParsedNode
  title: string
  busy: boolean
  onDecision: (decision: ReconciliationDecision) => Promise<boolean>
}) {
  const [choice, setChoice] = useState<'retry' | 'failed' | null>(null)
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [result, setResult] = useState('')
  const [body, setBody] = useState('')
  const [fields, setFields] = useState<Record<string, string>>({})
  const [raw, setRaw] = useState(false)
  const verify = definition.executor === 'verify'
  const agent = definition.executor === 'agent'
  const outputFields = agentConfigSchema.safeParse(definition.config).data?.outputFields ?? []
  const required = run.cancelRequested ? [] : requiredPaths(run.definition, node.id)
  const candidate =
    agent && !raw
      ? JSON.stringify({ text: body, ...(outputFields.length ? { structured: fields } : {}) })
      : result
  const check = checkReconcileOutput(candidate, required, definition)
  const disabled = busy || run.status !== 'uncertain'
  const timedOut = node.failure?.code === 'timeout'
  const waiting = Object.values(run.nodes).filter(
    (item) => item.id !== node.id && item.status === 'uncertain',
  ).length
  const hasApproval = Object.values(run.nodes).some((item) => item.status === 'waiting_approval')
  const waitMessage = run.cancelRequested
    ? '工作流已请求取消，不允许重试。'
    : waiting
      ? '仍有 ' + waiting + ' 个节点待处理，全部处理后才可继续。'
      : hasApproval
        ? '还有人工审批等待处理；处理审批后可恢复运行。'
        : run.pauseRequested
          ? '工作流已主动暂停；处理后仍保持暂停。'
          : '处理后将自动继续原工作流，已成功节点不会重新执行。'
  const submit = async () => {
    if (!choice || disabled || (choice === 'retry' && run.cancelRequested)) return
    const reason =
      '用户确认' +
      (choice === 'retry' ? '授权一次重试' : '按失败处理') +
      '；节点：' +
      node.id +
      '；异常：' +
      (node.failure?.code ?? '外部结果未知') +
      (note.trim() ? '；说明：' + note.trim() : '')
    const accepted = await onDecision(
      choice === 'retry'
        ? { action: 'retry', reason }
        : { action: 'failed', reason, error: '用户决定将未确认的执行结果按失败处理' },
    )
    if (accepted) setChoice(null)
  }
  return (
    <div className="space-y-3 rounded-md border border-amber-500/50 p-3">
      <div className="space-y-1">
        <p className="text-xs font-medium text-amber-700 dark:text-amber-400">需要你决定</p>
        <h3 className="text-sm font-semibold text-amber-700 dark:text-amber-400">
          {title} · {timedOut ? '执行超时' : '执行结果未确认'}
        </h3>
        {timedOut && definition.timeoutMs !== undefined && (
          <p className="text-xs text-muted-foreground">
            每次执行限时 {definition.timeoutMs / 1000} 秒 · 已尝试 {node.attempts} 次
          </p>
        )}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {timedOut
          ? '本次执行超过节点限时，未取得可确认的结果，不能直接判定成功或失败。'
          : '本次执行尚未取得可确认的结果，不能直接判定成功或失败。'}
        {verify ? ' 验收节点必须实际取得报告，不能手工标记通过。' : ''}
      </p>
      {!timedOut && node.error && <p className="text-xs text-muted-foreground">{node.error}</p>}
      <p className="text-xs leading-relaxed">{waitMessage}</p>
      {run.status !== 'uncertain' && (
        <p className="text-xs text-muted-foreground">
          正在等待其它活动节点结束，到达安全边界后才能处理。
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={disabled || run.cancelRequested}
          onClick={() => {
            setNote('')
            setChoice('retry')
          }}
        >
          <RefreshCw /> 重试并继续
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => {
            setNote('')
            setChoice('failed')
          }}
        >
          按失败处理
        </Button>
      </div>
      {timedOut && node.attempts > 1 && (
        <p className="text-xs text-muted-foreground">
          当前运行使用冻结的超时配置。若连续超时，可在结束本次运行后复制工作流、调整节点超时，再创建新运行。
        </p>
      )}
      {!verify && (
        <Collapsible className="border-t pt-2">
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="w-full justify-between px-1 text-xs">
              高级：已取得实际输出 <ChevronDown />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-2 pt-2">
            <p className="text-xs text-muted-foreground">
              仅补录你确实拿到的真实结果，不要猜测。
              {agent ? '仅可填写正文与声明字段；不补造联网来源、工具回执或用量。' : ''}
              {required.length ? '已知下游依赖：' + formatPaths(required) + '。' : ''}
            </p>
            <label className="block space-y-1 text-xs">
              实际结果依据（必填）
              <Input
                aria-label="核实依据"
                placeholder="例如已从目标系统取得实际结果"
                maxLength={4000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {agent && !raw ? (
              <>
                <label className="block space-y-1 text-xs">
                  实际产物正文
                  <Textarea
                    aria-label="实际产物正文"
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                  />
                </label>
                {outputFields.map((field) => (
                  <label key={field.name} className="block space-y-1 text-xs">
                    {field.name}
                    <Textarea
                      value={fields[field.name] ?? ''}
                      onChange={(e) =>
                        setFields((old) => ({ ...old, [field.name]: e.target.value }))
                      }
                    />
                  </label>
                ))}
              </>
            ) : (
              <Textarea
                aria-label="核实输出"
                placeholder="填写真实 JSON 输出（普通任务允许 null）"
                className="font-mono text-xs"
                value={result}
                onChange={(e) => setResult(e.target.value)}
              />
            )}
            {agent && (
              <Button
                variant="ghost"
                size="sm"
                className="text-xs"
                onClick={() => {
                  if (!raw) setResult(candidate)
                  setRaw(!raw)
                }}
              >
                {raw ? '返回正文与字段表单' : '复杂产物：使用 JSON'}
              </Button>
            )}
            {!check.ok && (raw || !agent ? result.trim() : body.trim()) && (
              <p role="alert" className="text-xs text-destructive">
                {check.message}
              </p>
            )}
            <Button
              size="sm"
              disabled={disabled || !reason.trim() || !check.ok}
              onClick={() => {
                if (check.ok)
                  void onDecision({
                    action: 'succeeded',
                    reason: reason.trim(),
                    output: check.value,
                  })
              }}
            >
              确认实际结果
            </Button>
          </CollapsibleContent>
        </Collapsible>
      )}
      <AlertDialog
        open={choice !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setChoice(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>
            {choice === 'retry' ? '确认重试并继续？' : '将此次执行按失败处理？'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {choice === 'retry'
              ? '再次执行可能重复产生模型费用或外部副作用。仅在确认可以安全重试时授权。已完成节点、原尝试与历史记录不受影响。'
              : '这不会声称已核实外部结果，也不会重试本节点。该节点将按失败处理，后续节点仍遵循原工作流依赖。'}{' '}
            {waitMessage}
          </AlertDialogDescription>
          <label className="block space-y-1 text-sm">
            补充说明（可选）
            <Textarea
              aria-label="补充说明（可选）"
              maxLength={3000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
            <Button
              variant={choice === 'failed' ? 'destructive' : 'default'}
              disabled={disabled || (choice === 'retry' && run.cancelRequested)}
              onClick={() => void submit()}
            >
              {choice === 'retry' ? '确认重试并继续' : '确认按失败处理'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
