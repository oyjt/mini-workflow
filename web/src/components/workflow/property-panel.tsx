import { Tabs, TabsList, TabsTrigger, TabsContent } from '../ui/tabs.tsx'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '../ui/collapsible.tsx'
import { Checkbox } from '../ui/checkbox.tsx'
import { SelectField, SelectOption } from '../ui/select-field.tsx'
import { Textarea } from '../ui/textarea.tsx'
import { Input } from '../ui/input.tsx'
import {
  agentConfigSchema,
  conditionConfigSchema,
  scriptConfigSchema,
  taskConfigSchema,
  palette,
  validateAgentBindings,
} from '../../../../studio/document.ts'
import {
  roles,
  skills,
  roleSchema,
  skillSchema,
  verifyConfigSchema,
  defaultVerifyConfig,
  toolNames,
  toolLabels,
  type AgentTool,
  hasNetworkTools,
} from '../../../../studio/agent.ts'
import { workflows } from '../../api/client.ts'
import { useState, useEffect } from 'react'
import { Settings2, Trash2, X } from 'lucide-react'
import { icons } from '../../nodes/registry.tsx'
import { z } from 'zod'
import { conditionSchema, joinRuleSchema, nodeSchema } from '../../../../src/schema.ts'
import { Button } from '../ui/button.tsx'
import { useEditorStore } from '../../stores/editor-store.ts'
import { AgentFields, VerifyFields } from './config-fields.tsx'
import type { StudioNode, StudioEdge } from '../../lib/adapter.ts'

const control = 'w-full bg-background text-xs md:text-xs'
type PropertyTab = 'basic' | 'io' | 'advanced'
function JsonField({
  label,
  value,
  onCommit,
}: {
  label: string
  value: unknown
  onCommit: (value: unknown) => void
}) {
  const [draft, setDraft] = useState(JSON.stringify(value ?? null, null, 2)),
    [error, setError] = useState('')
  useEffect(() => {
    setDraft(JSON.stringify(value ?? null, null, 2))
    setError('')
  }, [JSON.stringify(value)])
  return (
    <label className="block text-xs font-medium">
      {label}
      <Textarea
        aria-label={label}
        aria-invalid={Boolean(error)}
        className={control + ' mt-1 min-h-24 font-mono text-xs'}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          try {
            const parsed = JSON.parse(draft)
            if (JSON.stringify(parsed) !== JSON.stringify(value ?? null)) onCommit(parsed)
            setError('')
          } catch (e) {
            setError(e instanceof Error ? e.message : '无效 JSON')
            useEditorStore.getState().setError('请修正无效配置；切换节点或标签将舍弃此未提交草稿')
          }
        }}
      />
      {error && <span className="text-destructive">{error}</span>}
    </label>
  )
}
function OutputBudgetField({
  label,
  ariaLabel,
  value,
  onChange,
}: {
  label: string
  ariaLabel: string
  value?: number | null
  onChange: (value: number | null | undefined) => void
}) {
  const [draft, setDraft] = useState(value == null ? '' : String(value))
  useEffect(() => setDraft(value == null ? '' : String(value)), [value])
  const parsed = Number(draft)
  const invalid = draft !== '' && (!Number.isInteger(parsed) || parsed < 128 || parsed > 1000000)
  return (
    <div className="space-y-2">
      <label className="block text-xs">
        {label}
        <Input
          aria-label={ariaLabel}
          aria-invalid={invalid}
          type="number"
          min={128}
          max={1000000}
          placeholder="继承模型 / 全局（默认 32768）"
          disabled={value === null}
          className={control + ' h-8 px-2' + ' mt-1'}
          value={draft}
          onChange={(e) => {
            const raw = e.target.value
            setDraft(raw)
            if (!raw) onChange(undefined)
            else {
              const number = Number(raw)
              if (Number.isInteger(number) && number >= 128 && number <= 1000000) onChange(number)
            }
          }}
          onBlur={() => {
            if (invalid) setDraft(value == null ? '' : String(value))
          }}
        />
        {invalid && <span className="text-destructive">请输入 128–1000000 的整数</span>}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <Checkbox
          checked={value === null}
          onCheckedChange={(checked) => onChange(checked === true ? null : undefined)}
        />
        使用 SDK / 供应商默认输出上限
      </label>
    </div>
  )
}
function ModelPicker({
  value,
  onChange,
}: {
  value?: string
  onChange: (value: string | undefined) => void
}) {
  const [ids, setIds] = useState<string[]>([])
  useEffect(() => {
    void workflows
      .aiStatus()
      .then((r) => setIds(r.models))
      .catch(() => setIds([]))
  }, [])
  return (
    <label className="block text-xs">
      节点模型
      <SelectField
        size="sm"
        containerClassName="w-full"
        aria-label="节点模型"
        className={control + ' mt-1'}
        value={value ?? ''}
        onValueChange={(selectedValue) => onChange(selectedValue || undefined)}
      >
        <SelectOption value="">默认服务端模型</SelectOption>
        {value && !ids.includes(value) && (
          <SelectOption value={value}>{value}（未登记）</SelectOption>
        )}
        {ids.map((id) => (
          <SelectOption value={id} key={id}>
            {id}
          </SelectOption>
        ))}
      </SelectField>
    </label>
  )
}
function LocalSkillPicker({
  value,
  onChange,
}: {
  value: string[]
  onChange: (value: string[]) => void
}) {
  const [ids, setIds] = useState<string[]>([])
  useEffect(() => {
    void workflows
      .aiStatus()
      .then((r) => setIds(r.skills))
      .catch(() => setIds([]))
  }, [])
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium">本地 Markdown Skills</p>
      {[...new Set([...ids, ...value])].map((id) => (
        <label key={id} className="flex items-center gap-2 text-xs">
          <Checkbox
            checked={value.includes(id)}
            onCheckedChange={(checked) =>
              onChange(checked === true ? [...value, id] : value.filter((v) => v !== id))
            }
          />
          {id}
          {!ids.includes(id) && '（未登记）'}
        </label>
      ))}
      {ids.length === 0 && (
        <p className="text-xs text-muted-foreground">服务端未配置本地技能目录。</p>
      )}
    </div>
  )
}
function AgentTools({
  value,
  onChange,
  reviewer,
}: {
  value: AgentTool[]
  onChange: (v: AgentTool[]) => void
  reviewer: boolean
}) {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof workflows.aiStatus>>>()
  useEffect(() => {
    void workflows
      .aiStatus()
      .then(setStatus)
      .catch(() => setStatus(undefined))
  }, [])
  const help: Record<AgentTool, string> = {
    webSearch:
      status?.webTools?.access === 'key'
        ? '服务端授权后直接调用 Tavily，可能消耗配置密钥额度。'
        : '授权后使用 Tavily 免密模式（受限）；搜索摘要不是原文。',
    webFetch: '仅提取用户指定网址或经授权搜索实际返回的来源，最多两条。',
    codeInterpreter: '旧权限已停用，取消后可按需明确选择确定性计算器。',
    readWebpage: '仅旧本地受限读取路径使用，保留 DNS、SSRF 防护，不与 Tavily 混用。',
    readFile: '旧附件权限已停用，请取消后保存。',
    calculator: '有限四则、百分比、求和、平均值和最值；不执行代码。',
  }
  return (
    <fieldset className="space-y-2 rounded-md border p-2">
      <legend className="px-1 text-xs font-medium">工具权限</legend>
      {toolNames
        .filter((t) => !['codeInterpreter', 'readFile'].includes(t) || value.includes(t))
        .map((t) => (
          <label key={t} className="flex items-start gap-2 text-xs">
            <Checkbox
              aria-label={toolLabels[t]}
              checked={value.includes(t)}
              disabled={reviewer}
              onCheckedChange={(checked) =>
                onChange(checked === true ? [...value, t] : value.filter((x) => x !== t))
              }
            />
            <span>
              <span className="font-medium">{toolLabels[t]}</span>
              <span className="block text-[11px] text-muted-foreground">{help[t]}</span>
            </span>
          </label>
        ))}
      {reviewer && (
        <p className="text-xs text-muted-foreground">
          独立 Reviewer 只审查已传入产物，不使用工具。
        </p>
      )}
    </fieldset>
  )
}

function BusinessConfig({
  node,
  setConfig,
  tab,
}: {
  node: StudioNode
  setConfig: (config: unknown) => void
  tab: PropertyTab
}) {
  const type = node.data.meta.type,
    value = node.data.definition.config
  const nodes = useEditorStore((s) => s.nodes),
    edges = useEditorStore((s) => s.edges)
  const parents = nodes.filter((n) => edges.some((e) => e.source === n.id && e.target === node.id))
  if (type === 'agent') {
    const config = agentConfigSchema.safeParse(value ?? {}).data ?? agentConfigSchema.parse({})
    const commitAgent = (next: typeof config) => {
      validateAgentBindings(
        node.id,
        next,
        nodes.map((n) => n.data.definition),
        edges.map((e) => e.data!.definition),
      )
      setConfig(next)
    }
    if (tab === 'io')
      return (
        <div className="space-y-3">
          <AgentFields config={config} parents={parents} commit={commitAgent} />
          <Collapsible className="rounded border p-2">
            <CollapsibleTrigger className="text-xs font-semibold">
              高级 JSON 配置
            </CollapsibleTrigger>
            <CollapsibleContent forceMount className="space-y-2 pt-2 data-[state=closed]:hidden">
              <JsonField
                label="字段绑定 (JSON)"
                value={config.bindings}
                onCommit={(bindings) =>
                  commitAgent(agentConfigSchema.parse({ ...config, bindings }))
                }
              />
              <p className="text-xs text-muted-foreground">
                例：[
                {JSON.stringify({
                  name: 'draft',
                  source: 'upstream',
                  nodeId: 'writer',
                  path: ['text'],
                })}
                ]。绑定非空时只传绑定字段，不传完整上游。输入 source 为 input，无 nodeId。
              </p>
              <JsonField
                label="结构化输出字段 (JSON)"
                value={config.outputFields}
                onCommit={(outputFields) =>
                  commitAgent(agentConfigSchema.parse({ ...config, outputFields }))
                }
              />
              <p className="text-xs text-muted-foreground">
                字段为 name、description；留空输出普通文本。
              </p>
            </CollapsibleContent>
          </Collapsible>
          <div className="rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">
            未配置字段绑定时，工作流输入及已激活的直接上游输出自动传入 Agent。
            {!!parents.length && (
              <div className="mt-2 flex flex-wrap gap-1">
                {parents.map((parent) => (
                  <span key={parent.id} className="rounded border bg-card px-1.5 py-0.5">
                    {parent.data.meta.title}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )
    if (tab === 'advanced')
      return (
        <div className="space-y-3">
          <OutputBudgetField
            key={node.id}
            label="节点每次调用输出 Token 上限"
            ariaLabel="输出 Token 上限"
            value={config.maxOutputTokens}
            onChange={(maxOutputTokens) => setConfig({ ...config, maxOutputTokens })}
          />
          <label className="block text-xs">
            最大工具循环步数
            <Input
              aria-label="最大工具循环步数"
              className={control + ' h-8 px-2' + ' mt-1'}
              type="number"
              min={1}
              max={8}
              value={config.maxSteps}
              onChange={(e) => setConfig({ ...config, maxSteps: Number(e.target.value) })}
            />
          </label>
          <AgentTools
            value={config.tools}
            reviewer={config.role === 'reviewer'}
            onChange={(tools) =>
              setConfig({
                ...config,
                tools,
                webpageScope: undefined,
                webProvider:
                  tools.some((t) => t === 'webSearch' || t === 'webFetch') &&
                  (config.webProvider === 'tavily' ||
                    !config.tools.some((t) => t === 'webSearch' || t === 'webFetch'))
                    ? 'tavily'
                    : undefined,
              })
            }
          />
          {config.tools.some((t) => t === 'webSearch' || t === 'webFetch') &&
            config.webProvider !== 'tavily' && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">
                  旧联网授权不包含 Tavily；明确重新授权并保存后，新运行才能联网。
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfig({ ...config, webProvider: 'tavily' })}
                >
                  授权当前选中的 Tavily 工具
                </Button>
              </div>
            )}
          {config.webpageScope === 'inputOnly' && (
            <p className="text-xs text-muted-foreground">
              历史授权只读取任务指定 URL；明确重新选择工具后才采用新来源读取范围。
            </p>
          )}
          <p className="text-[11px] text-muted-foreground">
            使用服务端配置模型。真实 Agent 不自动重试，不执行 Shell 或写入文件。
          </p>
        </div>
      )
    return (
      <div className="space-y-3">
        <label className="block text-xs">
          角色 (Role)
          <SelectField
            size="sm"
            containerClassName="w-full"
            aria-label="Agent 角色"
            className={control + ' mt-1'}
            value={config.role}
            onValueChange={(selectedValue) => {
              const role = roleSchema.parse(selectedValue)
              setConfig({
                ...config,
                role,
                tools: role === 'reviewer' ? [] : config.tools,
              })
            }}
          >
            {Object.entries(roles).map(([key, role]) => (
              <SelectOption key={key} value={key}>
                {role.label}
              </SelectOption>
            ))}
          </SelectField>
        </label>
        <ModelPicker value={config.model} onChange={(model) => setConfig({ ...config, model })} />
        <div className="space-y-2">
          <p className="text-xs font-medium">Skills（方法）</p>
          <div className="flex flex-wrap gap-1">
            {config.skills.map((id) => (
              <Button
                key={id}
                type="button"
                variant="secondary"
                size="xs"
                aria-label={'移除技能 ' + skills[id].label}
                onClick={() =>
                  setConfig({ ...config, skills: config.skills.filter((value) => value !== id) })
                }
                className="gap-1 px-2 text-xs"
              >
                {skills[id].label} <X size={12} />
              </Button>
            ))}
            <Collapsible className="relative">
              <CollapsibleTrigger asChild>
                <Button variant="outline" size="xs">
                  ＋ 添加
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent forceMount className="space-y-2 pt-2 data-[state=closed]:hidden">
                <div className="mt-1 space-y-2 rounded-md border bg-card p-2">
                  {Object.entries(skills).map(([id, item]) => {
                    const skill = skillSchema.parse(id)
                    return (
                      <label key={id} className="flex items-center gap-2 text-xs">
                        <Checkbox
                          checked={config.skills.includes(skill)}
                          onCheckedChange={(checked) =>
                            setConfig({
                              ...config,
                              skills:
                                checked === true
                                  ? [...config.skills, skill]
                                  : config.skills.filter((v) => v !== skill),
                            })
                          }
                        />
                        {item.label}
                      </label>
                    )
                  })}
                </div>
              </CollapsibleContent>
            </Collapsible>
          </div>
          <p className="text-[11px] text-muted-foreground">技能只提供指令，不新增工具权限。</p>
        </div>
        <LocalSkillPicker
          value={config.localSkills}
          onChange={(localSkills) => setConfig({ ...config, localSkills })}
        />
        <label className="block text-xs">
          系统提示词（可选）
          <Textarea
            aria-label="系统提示词"
            rows={3}
            className={control + ' mt-1'}
            value={config.systemPrompt}
            onChange={(e) => setConfig({ ...config, systemPrompt: e.target.value })}
          />
        </label>

        <label className="block text-xs">
          任务提示词
          <Textarea
            aria-label="Agent Prompt"
            className={control + ' mt-1 min-h-28'}
            value={config.prompt}
            onChange={(e) => setConfig({ ...config, prompt: e.target.value })}
            placeholder="描述 Agent 的职责与输出要求"
          />
        </label>
      </div>
    )
  }
  if (tab !== 'basic') {
    if (tab !== 'io') return null
    return (
      <section className="space-y-2 text-xs">
        <h3 className="font-semibold">直接上游输入</h3>
        {parents.length ? (
          parents.map((parent) => (
            <div key={parent.id} className="rounded-md border p-2">
              {parent.data.meta.title}
            </div>
          ))
        ) : (
          <p className="text-muted-foreground">由工作流任务输入提供。</p>
        )}
        <p className="text-muted-foreground">{palette[type].description}</p>
      </section>
    )
  }
  if (type === 'verify') {
    const config = verifyConfigSchema.safeParse(value ?? {}).data ?? defaultVerifyConfig
    return (
      <div className="space-y-3 rounded-lg border p-3">
        <h3 className="text-xs font-semibold">质量验收 · Verify</h3>
        <label className="block text-xs">
          验收方式
          <SelectField
            size="sm"
            containerClassName="w-full"
            aria-label="验收方式"
            className={control + ' mt-1'}
            value={config.mode}
            onValueChange={(selectedValue) => {
              setConfig(
                selectedValue === 'assert'
                  ? { ...defaultVerifyConfig, source: config.source }
                  : {
                      mode: 'judge',
                      source: config.source,
                      criteria: ['产物满足任务中明确的要求'],
                    },
              )
            }}
          >
            <SelectOption value="assert">确定性 Assert</SelectOption>
            <SelectOption value="judge">AI Judge</SelectOption>
          </SelectField>
        </label>
        <label className="block text-xs">
          验收来源
          <SelectField
            size="sm"
            containerClassName="w-full"
            aria-label="验收来源"
            className={control + ' mt-1'}
            value={config.source ?? ''}
            onValueChange={(selectedValue) =>
              setConfig({ ...config, source: selectedValue || undefined })
            }
          >
            <SelectOption value="">自动（单上游产物 / 多上游集合）</SelectOption>
            {parents.map((parent) => (
              <SelectOption key={parent.id} value={parent.id}>
                {parent.data.meta.title}
              </SelectOption>
            ))}
          </SelectField>
        </label>
        {config.mode === 'judge' && (
          <label className="block text-xs">
            事实证据来源（可选，直接上游）
            <SelectField
              size="sm"
              containerClassName="w-full"
              aria-label="事实证据来源"
              className={control + ' mt-1'}
              value={config.evidenceSource ?? ''}
              onValueChange={(selectedValue) =>
                setConfig({ ...config, evidenceSource: selectedValue || undefined })
              }
            >
              <SelectOption value="">未配置</SelectOption>
              {parents
                .filter(
                  (p) =>
                    p.data.definition.executor === 'agent' &&
                    hasNetworkTools(p.data.definition.config),
                )
                .map((p) => (
                  <SelectOption key={p.id} value={p.id}>
                    {p.data.meta.title}
                  </SelectOption>
                ))}
            </SelectField>
            <span className="block text-muted-foreground">
              配置后必须有已读取原文且引用真实来源，否则验收失败。
            </span>
          </label>
        )}
        <label className="block text-xs">
          自动返工目标
          <SelectField
            size="sm"
            containerClassName="w-full"
            aria-label="自动返工目标"
            className={control + ' mt-1'}
            value={config.rework?.target ?? ''}
            onValueChange={(selectedValue) =>
              setConfig({
                ...config,
                rework: selectedValue
                  ? { target: selectedValue, maxRounds: config.rework?.maxRounds ?? 1 }
                  : undefined,
              })
            }
          >
            <SelectOption value="">不自动返工</SelectOption>
            {parents
              .filter((parent) => parent.data.meta.type === 'agent')
              .map((parent) => (
                <SelectOption key={parent.id} value={parent.id}>
                  {parent.data.meta.title}
                </SelectOption>
              ))}
          </SelectField>
        </label>
        {config.rework && (
          <label className="block text-xs">
            返工上限（1–3）
            <Input
              aria-label="返工上限"
              className={control + ' h-8 px-2' + ' mt-1'}
              type="number"
              min={1}
              max={3}
              value={config.rework.maxRounds}
              onChange={(e) =>
                setConfig({
                  ...config,
                  rework: { ...config.rework!, maxRounds: Number(e.target.value) },
                })
              }
            />
          </label>
        )}
        <VerifyFields config={config} parents={parents} commit={setConfig} />
        {config.mode === 'assert' ? (
          <>
            <Collapsible className="rounded border p-2">
              <CollapsibleTrigger className="text-xs font-semibold">
                高级 JSON 配置
              </CollapsibleTrigger>
              <CollapsibleContent forceMount className="space-y-2 pt-2 data-[state=closed]:hidden">
                <JsonField
                  key={node.id + 'assert'}
                  label="断言列表 (JSON)"
                  value={config.assertions}
                  onCommit={(assertions) =>
                    setConfig(verifyConfigSchema.parse({ ...config, assertions }))
                  }
                />
                <p className="text-[11px] text-muted-foreground">
                  每项包含 label、path、op；eq/contains/min_length/max_length 还需 value。path 如
                  [“text”]，空数组代表整体。支持
                  exists、non_empty、eq、contains、min_length、max_length。
                </p>
              </CollapsibleContent>
            </Collapsible>
          </>
        ) : (
          <>
            <ModelPicker
              value={config.model}
              onChange={(model) => setConfig({ ...config, model })}
            />
            <OutputBudgetField
              key={node.id}
              label="验收输出 Token 上限"
              ariaLabel="验收输出 Token 上限"
              value={config.maxOutputTokens}
              onChange={(maxOutputTokens) => setConfig({ ...config, maxOutputTokens })}
            />
            <Collapsible className="rounded border p-2">
              <CollapsibleTrigger className="text-xs font-semibold">
                高级 JSON 配置
              </CollapsibleTrigger>
              <CollapsibleContent forceMount className="space-y-2 pt-2 data-[state=closed]:hidden">
                <JsonField
                  key={node.id + 'criteria'}
                  label="验收标准 (JSON 字符串数组)"
                  value={config.criteria}
                  onCommit={(criteria) =>
                    setConfig(verifyConfigSchema.parse({ ...config, criteria }))
                  }
                />
                <p className="text-[11px] text-muted-foreground">
                  独立模型按标准逐项评判并引用证据。验收失败、模型输出错误和调用故障均阻断正常下游。
                </p>
              </CollapsibleContent>
            </Collapsible>
          </>
        )}
      </div>
    )
  }
  if (type === 'read-webpage')
    return (
      <div className="rounded-lg border bg-muted/40 p-3 text-xs leading-relaxed">
        {value && typeof value === 'object' && 'manualOnly' in value && value.manualOnly === true
          ? '旧原文补录副本：仅用于网页读取失败后的原文处理，不能直接运行。不发生联网。'
          : '从任务输入的 URL（纯文本链接或 JSON 的 url 字段）进行旧本地受限网页读取。'}
        输出 title、url、text、truncated。
      </div>
    )
  if (type === 'demo-agent')
    return (
      <p className="text-sm text-destructive">旧演示节点已停用；请删除并添加真实 Agent 节点。</p>
    )
  if (type === 'condition') {
    const config =
      conditionConfigSchema.safeParse(value ?? {}).data ?? conditionConfigSchema.parse({})
    return (
      <div className="space-y-3 rounded-lg border p-3">
        <h3 className="text-xs font-semibold">条件分支规则</h3>
        <label className="block text-xs">
          比较来源
          <SelectField
            size="sm"
            containerClassName="w-full"
            aria-label="条件来源"
            className={control + ' mt-1'}
            value={config.source ?? ''}
            onValueChange={(selectedValue) =>
              setConfig({ ...config, source: selectedValue || undefined })
            }
          >
            <SelectOption value="">自动上游 / 工作流输入</SelectOption>
            {parents.map((n) => (
              <SelectOption key={n.id} value={n.id}>
                {n.data.meta.title}
              </SelectOption>
            ))}
          </SelectField>
        </label>
        <JsonField
          label="安全条件规则"
          value={config.rule}
          onCommit={(rule) => setConfig({ ...config, rule: conditionSchema.parse(rule) })}
        />
        <p className="text-[11px] text-muted-foreground">true/false 端口依据 result 布尔值选择。</p>
      </div>
    )
  }
  if (type === 'script') {
    const config = scriptConfigSchema.safeParse(value).data ?? { operation: 'identity' as const }
    return (
      <div className="space-y-3 rounded-lg border p-3">
        <h3 className="text-xs font-semibold">受限数据操作</h3>
        <SelectField
          size="sm"
          containerClassName="w-full"
          aria-label="脚本操作"
          className={control}
          value={config.operation}
          onValueChange={(selectedValue) => setConfig({ ...config, operation: selectedValue })}
        >
          <SelectOption value="identity">原样返回</SelectOption>
          <SelectOption value="count">元素计数</SelectOption>
          <SelectOption value="sum">数字求和</SelectOption>
        </SelectField>
        <JsonField
          label="输入覆盖 (JSON)"
          value={'value' in config ? config.value : undefined}
          onCommit={(value) => setConfig({ ...config, value: z.json().parse(value) })}
        />
        <p className="text-[11px] text-muted-foreground">不会执行 Shell 或任意脚本。</p>
      </div>
    )
  }
  if (type === 'task' && node.data.definition.executor === 'task') {
    const config = taskConfigSchema.safeParse(value ?? {}).data ?? taskConfigSchema.parse({})
    return (
      <div className="space-y-3 rounded-lg border p-3">
        <h3 className="text-xs font-semibold">任务配置</h3>
        <label className="block text-xs">
          延时 (ms)
          <Input
            aria-label="任务耗时"
            type="number"
            min={0}
            max={60000}
            className={control + ' h-8 px-2' + ' mt-1'}
            value={config.delayMs}
            onChange={(e) => setConfig({ ...config, delayMs: Number(e.target.value) })}
          />
        </label>
        {Boolean(config.failAttempts) && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setConfig({ ...config, failAttempts: undefined })}
          >
            移除旧模拟失败配置
          </Button>
        )}
        <JsonField
          label="固定输出 (JSON)"
          value={config.value}
          onCommit={(value) => setConfig({ ...config, value: z.json().parse(value) })}
        />
      </div>
    )
  }
  return null
}
function NodeProperties({ node }: { node: StudioNode }) {
  const { definition, meta } = node.data
  const [tab, setTab] = useState<PropertyTab>('basic')
  const update = useEditorStore((s) => s.updateNode)
  const setDef = (patch: Partial<typeof definition>) =>
    update(node.id, { ...definition, ...patch }, meta)
  return (
    <Tabs
      data-node-properties
      value={tab}
      onValueChange={(value) => setTab(value as PropertyTab)}
      activationMode="manual"
      className="gap-0"
    >
      <TabsList
        variant="line"
        className="w-full h-auto rounded-none border-b px-2 py-0"
        aria-label="节点属性分类"
      >
        {(
          [
            ['basic', '基础配置'],
            ['io', '输入输出'],
            ['advanced', '高级'],
          ] as const
        ).map(([key, label]) => (
          <TabsTrigger key={key} value={key} className="h-9 rounded-none px-1 text-xs">
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={tab} key={tab} className="space-y-3 p-3">
        {tab === 'basic' && (
          <label className="block text-xs font-medium">
            节点名称
            <Input
              aria-label="节点名称"
              className={control + ' h-8 px-2' + ' mt-1'}
              value={meta.title}
              onChange={(e) => update(node.id, definition, { ...meta, title: e.target.value })}
            />
          </label>
        )}
        {tab === 'advanced' && (
          <>
            <div className="text-[11px] text-muted-foreground break-all">ID: {node.id}</div>
            <label className="block text-xs font-medium">
              汇合规则
              <SelectField
                size="sm"
                containerClassName="w-full"
                aria-label="汇合规则"
                className={control + ' mt-1'}
                value={definition.join ?? 'all_success'}
                onValueChange={(selectedValue) =>
                  setDef({ join: joinRuleSchema.parse(selectedValue) })
                }
              >
                {joinRuleSchema.options.map((j) => (
                  <SelectOption key={j} value={j}>
                    {j}
                  </SelectOption>
                ))}
              </SelectField>
            </label>
            {definition.kind !== 'approval' && (
              <>
                <label className="block text-xs font-medium">
                  超时（毫秒）
                  <Input
                    aria-label="超时（毫秒）"
                    className={control + ' h-8 px-2' + ' mt-1'}
                    type="number"
                    min="1"
                    value={definition.timeoutMs ?? ''}
                    onChange={(e) =>
                      setDef({ timeoutMs: e.target.value ? Number(e.target.value) : undefined })
                    }
                  />
                </label>
                {meta.type !== 'agent' && meta.type !== 'verify' && (
                  <>
                    <label className="flex items-center gap-2 text-xs">
                      <Checkbox
                        checked={definition.idempotent ?? false}
                        onCheckedChange={(checked) => setDef({ idempotent: checked === true })}
                      />
                      执行器可安全重试（幂等）
                    </label>
                    <JsonField
                      key={node.id + 'retry'}
                      label="重试策略 (JSON)"
                      value={definition.retry ?? null}
                      onCommit={(value) => {
                        const parsed = nodeSchema.parse({
                          ...definition,
                          retry: value ?? undefined,
                        })
                        setDef({ retry: parsed.retry })
                      }}
                    />
                  </>
                )}

                <JsonField
                  key={node.id + 'config'}
                  label="节点配置 (JSON)"
                  value={definition.config ?? null}
                  onCommit={(value) => {
                    const data =
                      meta.type === 'agent'
                        ? agentConfigSchema.parse(value)
                        : meta.type === 'verify'
                          ? verifyConfigSchema.parse(value)
                          : value
                    if (meta.type === 'agent') {
                      const state = useEditorStore.getState()
                      validateAgentBindings(
                        node.id,
                        agentConfigSchema.parse(data),
                        state.nodes.map((n) => n.data.definition),
                        state.edges.map((e) => e.data!.definition),
                      )
                    }
                    setDef({ config: z.json().parse(JSON.parse(JSON.stringify(data))) })
                  }}
                />
              </>
            )}
          </>
        )}
        {definition.kind !== 'approval' && (
          <BusinessConfig
            node={node}
            tab={tab}
            setConfig={(config) => {
              try {
                setDef({ config: z.json().parse(JSON.parse(JSON.stringify(config))) })
              } catch (e) {
                useEditorStore.getState().setError(e instanceof Error ? e.message : '配置无效')
              }
            }}
          />
        )}
        {tab === 'advanced' && (
          <Button
            size="sm"
            variant="outline"
            className="w-full text-destructive"
            onClick={() => useEditorStore.getState().remove(node.id)}
          >
            <Trash2 size={15} />
            删除节点
          </Button>
        )}
      </TabsContent>
    </Tabs>
  )
}
function EdgeProperties({ edge }: { edge: StudioEdge }) {
  return (
    <div className="space-y-4">
      <div className="rounded-md bg-muted p-3 text-xs break-all">
        {edge.source} → {edge.target}
      </div>
      <JsonField
        label="路由条件 (JSON)"
        value={edge.data?.definition.when ?? null}
        onCommit={(value) =>
          useEditorStore.getState().updateEdge(edge.id, {
            from: edge.source,
            to: edge.target,
            when: value === null ? undefined : conditionSchema.parse(value),
          })
        }
      />
      <Button
        variant="outline"
        size="sm"
        className="w-full text-destructive"
        onClick={() => useEditorStore.getState().changeEdges([{ type: 'remove', id: edge.id }])}
      >
        <Trash2 size={15} />
        删除连线
      </Button>
    </div>
  )
}
export function PropertyPanel({ onClose }: { onClose?: () => void }) {
  const node = useEditorStore((s) => s.nodes.find((n) => n.selected)),
    edge = useEditorStore((s) => s.edges.find((e) => e.selected))
  const Icon = node ? icons[node.data.meta.type] : Settings2
  return (
    <aside className="h-full overflow-auto">
      <header className="flex items-center gap-2 border-b p-3">
        <Icon size={16} className="shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {node
            ? node.data.meta.title + ' (' + palette[node.data.meta.type].label + ')'
            : edge
              ? '连线属性'
              : '属性'}
        </h2>
        {onClose && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="关闭属性面板"
            onClick={onClose}
          >
            <X size={15} />
          </Button>
        )}
      </header>
      {node ? (
        <NodeProperties key={node.id} node={node} />
      ) : edge ? (
        <div className="p-3">
          <EdgeProperties key={edge.id} edge={edge} />
        </div>
      ) : (
        <div className="m-3 rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
          选择节点或连线以配置属性
        </div>
      )}
    </aside>
  )
}
