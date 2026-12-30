import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import {
  agentConfigSchema,
  roles,
  skills,
  toolLabels,
  verifyConfigSchema,
} from '../../../../studio/agent.ts'
import {
  conditionConfigSchema,
  inferType,
  palette,
  scriptConfigSchema,
  taskConfigSchema,
} from '../../../../studio/document.ts'
import type { ExecutionInput, JsonValue, NodeRun, ParsedNode } from '../../../../src/types.ts'
import { statusInfo } from '../../nodes/registry.tsx'
import { failureLabel } from '../../lib/run-metrics.ts'
import { Button } from '../ui/button.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../ui/collapsible.tsx'
import { ContentView, RawJson } from './run-content.tsx'

type Labels = (id: string) => string
type Row = [label: string, value: ReactNode]
function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="divide-y rounded-lg border bg-background px-3 text-xs">
      {rows.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-3 py-2.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Collapsible className="rounded-lg border bg-background p-2">
      <CollapsibleTrigger asChild>
        <Button size="sm" variant="ghost" className="w-full justify-between px-1 text-xs">
          {title}
          <ChevronDown />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 px-1 pb-1 pt-2">{children}</CollapsibleContent>
    </Collapsible>
  )
}
function List({ values }: { values: string[] }) {
  return (
    <ol className="list-decimal space-y-1 pl-4">
      {values.map((value, index) => (
        <li key={index}>{value}</li>
      ))}
    </ol>
  )
}
const budgetLabel = (value?: number | null) =>
  value === undefined
    ? '继承模型/服务设置'
    : value === null
      ? '模型服务默认'
      : value.toLocaleString() + ' Token'
const duration = (ms: number) => (ms / 1000).toFixed(2) + ' s'
const conditions = { eq: '等于', ne: '不等于', exists: '存在' }
const assertions = {
  eq: '等于',
  contains: '包含',
  exists: '存在',
  non_empty: '非空',
  min_length: '最小长度',
  max_length: '最大长度',
}
const joins = {
  all_success: '全部成功',
  all_done: '全部结束',
  none_failed_min_one_success: '无失败且至少一个成功',
}

/** 仅用冻结输入及实际成功入边，不回读当前模板或猜测未执行的分支。 */
export function NodeInputView({ input, titleOf }: { input?: ExecutionInput; titleOf: Labels }) {
  function content(title: string, value: JsonValue) {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      typeof value.text === 'string'
    ) {
      return (
        <div className="space-y-2">
          {typeof value.title === 'string' && (
            <p className="text-sm font-medium break-words">{value.title}</p>
          )}
          {typeof value.url === 'string' && (
            <p className="text-xs text-muted-foreground break-all">{value.url}</p>
          )}
          <ContentView title={title} value={value.text} showRaw={false} />
          {value.structured !== undefined && (
            <Fold title="结构化字段">
              <ContentView title="字段内容" value={value.structured} showRaw={false} />
            </Fold>
          )}
        </div>
      )
    }
    return <ContentView title={title} value={value} showRaw={false} />
  }
  return (
    <section aria-label="实际输入" className="space-y-2">
      <h3 className="text-xs font-semibold">实际输入</h3>
      {!input ? (
        <p className="text-xs text-muted-foreground">尚未记录实际输入</p>
      ) : (
        <>
          {content('用户任务', input.input)}
          {Object.keys(input.upstream).length > 0 && (
            <Fold title={'上游产物 · ' + Object.keys(input.upstream).length + ' 个节点'}>
              {Object.entries(input.upstream).map(([id, value]) => (
                <div className="space-y-2" key={id}>
                  {content(titleOf(id), value)}
                </div>
              ))}
            </Fold>
          )}
          <p className="text-xs text-muted-foreground">
            完整冻结输入及技术字段可在下方调试数据中查看。
          </p>
        </>
      )}
    </section>
  )
}

/** 只解析现有配置 Schema，中文摘要不替代完整冻结定义。 */
export function NodeConfigView({
  definition: def,
  titleOf,
}: {
  definition: ParsedNode
  titleOf: Labels
}) {
  const rows: Row[] = [['节点类型', palette[inferType(def)].label]]
  const agent = def.executor === 'agent' ? agentConfigSchema.safeParse(def.config).data : undefined
  const verify =
    def.executor === 'verify' ? verifyConfigSchema.safeParse(def.config).data : undefined
  let extra: ReactNode = null
  if (verify) {
    rows.push(
      ['验收方式', verify.mode === 'judge' ? 'AI 验收（LLM Judge）' : '确定性断言'],
      ['验收对象', verify.source ? titleOf(verify.source) : '已激活的上游产物'],
    )
    if (verify.mode === 'judge') {
      if (verify.evidenceSource) rows.push(['证据来源', titleOf(verify.evidenceSource)])
      rows.push(
        ['验收标准', <List values={verify.criteria} />],
        ['模型配置', verify.model ?? '继承默认模型'],
        ['输出预算', budgetLabel(verify.maxOutputTokens)],
      )
    } else {
      rows.push([
        '验收标准',
        <List
          values={verify.assertions.map(
            (rule) =>
              rule.label +
              ' · ' +
              (rule.path.join('.') || '整个产物') +
              ' ' +
              assertions[rule.op] +
              ('value' in rule ? ' ' + JSON.stringify(rule.value) : ''),
          )}
        />,
      ])
    }
    rows.push([
      '自动返工',
      verify.rework
        ? titleOf(verify.rework.target) + '（最多 ' + verify.rework.maxRounds + ' 次）'
        : '未配置',
    ])
  } else if (agent) {
    rows.push(
      ['角色', roles[agent.role].label],
      ['模型配置', agent.model ?? '继承默认模型'],
      [
        '工具权限',
        agent.tools.length ? agent.tools.map((t) => toolLabels[t]).join('、') : '未授权工具',
      ],
    )
    if (agent.webpageScope) rows.push(['网页范围', '仅限输入网址'])
    if (agent.skills.length || agent.localSkills.length)
      rows.push([
        '技能',
        [...agent.skills.map((id) => skills[id].label), ...agent.localSkills].join('、'),
      ])
    rows.push(
      ['工具循环上限', agent.maxSteps + ' 步'],
      ['输出预算', budgetLabel(agent.maxOutputTokens)],
    )
    extra = (
      <>
        {agent.prompt && (
          <Fold title="任务提示词">
            <ContentView title="Prompt" value={agent.prompt} showRaw={false} />
          </Fold>
        )}
        {agent.systemPrompt && (
          <Fold title="系统提示词">
            <ContentView title="System Prompt" value={agent.systemPrompt} showRaw={false} />
          </Fold>
        )}
        {agent.bindings.length > 0 && (
          <Fold title={'输入变量 · ' + agent.bindings.length + ' 项'}>
            <List
              values={agent.bindings.map(
                (b) =>
                  b.name +
                  ' ← ' +
                  (b.source === 'input' ? '用户任务' : titleOf(b.nodeId)) +
                  ' / ' +
                  (b.path.join('.') || '整个值'),
              )}
            />
          </Fold>
        )}
        {agent.outputFields.length > 0 && (
          <Fold title={'结构化输出 · ' + agent.outputFields.length + ' 项'}>
            <List values={agent.outputFields.map((f) => f.name + '：' + f.description)} />
          </Fold>
        )}
      </>
    )
  } else if (def.executor === 'condition') {
    const c = conditionConfigSchema.safeParse(def.config).data
    if (c)
      rows.push(
        ['判断来源', c.source ? titleOf(c.source) : '唯一上游或用户任务'],
        [
          '判断条件',
          (c.rule.path.join('.') || '整个值') +
            ' ' +
            conditions[c.rule.op] +
            ('value' in c.rule ? ' ' + JSON.stringify(c.rule.value) : ''),
        ],
      )
  } else if (def.executor === 'script') {
    const c = scriptConfigSchema.safeParse(def.config).data
    if (c) {
      rows.push(['数据操作', { identity: '原样返回', count: '计数', sum: '求和' }[c.operation]])
      if (c.value !== undefined)
        extra = (
          <Fold title="固定输入值">
            <ContentView title="输入值" value={c.value} showRaw={false} />
          </Fold>
        )
    }
  } else if (def.executor === 'task') {
    const c = taskConfigSchema.safeParse(def.config).data
    if (c) {
      rows.push(
        ['配置延迟', duration(c.delayMs)],
        ['返回方式', c.value === undefined ? '原任务和上游产物' : '配置的固定值'],
      )
      if (c.value !== undefined)
        extra = (
          <Fold title="固定返回值">
            <ContentView title="返回值" value={c.value} showRaw={false} />
          </Fold>
        )
    }
  } else if (def.executor === 'read-webpage') {
    rows.push([
      '网页读取方式',
      def.config &&
      typeof def.config === 'object' &&
      'manualOnly' in def.config &&
      def.config.manualOnly === true
        ? '仅用户提供原文'
        : '指定公开网页（读取失败后可补录原文）',
    ])
  }
  if (def.kind === 'task') {
    rows.push(
      ['超时限制', def.timeoutMs === undefined ? '未配置' : duration(def.timeoutMs)],
      [
        '自动重试',
        def.retry && def.retry.maxAttempts > 1
          ? '最多 ' + def.retry.maxAttempts + ' 次尝试'
          : '不自动重试',
      ],
      ['汇合规则', joins[def.join]],
    )
  }
  return (
    <section aria-label="节点配置" className="space-y-2">
      <h3 className="text-xs font-semibold">节点配置</h3>
      <Rows rows={rows} />
      {extra}
    </section>
  )
}

export function NodeAttemptsView({ node }: { node: NodeRun }) {
  const attempts = node.attemptHistory ?? []
  return (
    <section aria-label="执行尝试" className="space-y-2">
      <h3 className="text-xs font-semibold">执行尝试 · {attempts.length} 次</h3>
      {!attempts.length ? (
        <p className="text-xs text-muted-foreground">暂无实际执行尝试</p>
      ) : (
        <ol className="divide-y rounded-lg border px-3">
          {attempts.map((a) => (
            <li key={a.attempt} className="space-y-1 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">第 {a.attempt} 次</span>
                <span className={statusInfo[a.status].className}>{statusInfo[a.status].label}</span>
                <span className="ml-auto text-muted-foreground">
                  {a.finishedAt === undefined
                    ? '执行中'
                    : duration(Math.max(0, a.finishedAt - a.startedAt))}
                </span>
              </div>
              <p className="text-muted-foreground">{new Date(a.startedAt).toLocaleString()}</p>
              {a.error && (
                <p className="break-words text-destructive">
                  {a.failure ? failureLabel(a.failure) + ' · ' : ''}
                  {a.error}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
      {node.reconciliation && (
        <p className="rounded border p-2 text-xs break-words">
          人工处理：
          {node.reconciliation.action === 'retry'
            ? '授权重试'
            : node.reconciliation.action === 'failed'
              ? '按失败处理'
              : '实际结果确认'}{' '}
          · {node.reconciliation.reason}
        </p>
      )}
    </section>
  )
}
export function NodeDebugView({ node, definition }: { node: NodeRun; definition: ParsedNode }) {
  return (
    <RawJson
      title="原始节点数据（JSON 调试）"
      name="节点原始数据"
      value={{
        input: node.input,
        definition,
        attempts: node.attemptHistory,
        reconciliation: node.reconciliation,
        output: node.output,
        failure: node.failure,
      }}
    />
  )
}
