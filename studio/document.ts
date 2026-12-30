import { z } from 'zod'
import { workflowSchema, idSchema, conditionSchema } from '../src/schema.ts'
import {
  agentConfigSchema,
  hasNetworkTools,
  hasReplayRestrictedTools,
  verifyConfigSchema,
  defaultVerifyConfig,
} from './agent.ts'
export { agentConfigSchema, verifyConfigSchema } from './agent.ts'
import { compileGraph } from '../src/graph.ts'
import type { NodeDefinition, EdgeDefinition, WorkflowRun } from '../src/types.ts'

export const nodeTypeSchema = z.enum([
  'start',
  'end',
  'task',
  'script',
  'agent',
  'verify',
  'demo-agent',
  'read-webpage',
  'condition',
  'approval',
])
export type StudioNodeType = z.infer<typeof nodeTypeSchema>
export const nodeMetaSchema = z.strictObject({
  title: z.string().min(1).max(100),
  type: nodeTypeSchema,
})
const point = z.strictObject({ x: z.number().finite(), y: z.number().finite() })
export const layoutSchema = z.strictObject({
  nodes: z.record(idSchema, point),
  viewport: point.extend({ zoom: z.number().min(0.05).max(8) }),
  direction: z.enum(['LR', 'TB']).default('LR'),
})
export const documentSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  version: z.int().nonnegative(),
  definition: workflowSchema,
  layout: layoutSchema,
  meta: z.record(idSchema, nodeMetaSchema),
})
export type WorkflowDocument = z.input<typeof documentSchema>
export type ParsedDocument = z.output<typeof documentSchema>
export type NodeMeta = z.infer<typeof nodeMetaSchema>
export const conditionConfigSchema = z.strictObject({
  rule: conditionSchema.default({ op: 'eq', path: ['ok'], value: true }),
  source: z.string().optional(),
})
const legacyDemoAgentConfigSchema = z.strictObject({
  prompt: z.string().max(20000).default(''),
  delayMs: z.int().min(0).max(60000).default(100),
  simulateFailure: z.boolean().default(false),
})
export const scriptConfigSchema = z.strictObject({
  operation: z.enum(['identity', 'count', 'sum']),
  value: z.json().optional(),
})
export const taskConfigSchema = z.strictObject({
  value: z.json().optional(),
  delayMs: z.int().min(0).max(60000).default(100),
  failAttempts: z.int().min(0).max(100).optional(),
})

export const palette: Record<StudioNodeType, { label: string; description: string }> = {
  start: { label: '开始', description: '传入工作流输入' },
  end: { label: '结束', description: '汇总上游输出' },
  condition: { label: '条件分支', description: '安全 JSON 条件判断' },
  approval: { label: '人工审批', description: '暂停并等待决定' },
  task: { label: '普通任务', description: '执行已注册任务' },
  script: { label: '受限脚本', description: '仅内置纯数据操作' },
  verify: { label: '验收', description: '确定性断言或 LLM 逐项评判' },
  agent: { label: 'AI Agent', description: '真实模型、任务推理及工具调用' },
  'read-webpage': {
    label: '网页阅读',
    description: '提取任务输入的公开网页正文',
  },
  'demo-agent': {
    label: '旧演示节点（已停用）',
    description: '旧数据保留，不能执行',
  },
}
export function defaultNode(type: StudioNodeType, id: string): NodeDefinition {
  if (type === 'demo-agent') throw Error('旧演示节点已停用')
  if (type === 'approval') return { id, kind: 'approval' }
  const config: NodeDefinition['config'] =
    type === 'agent'
      ? { prompt: '', maxSteps: 4, tools: [] }
      : type === 'verify'
        ? structuredClone(defaultVerifyConfig)
        : type === 'task'
          ? { delayMs: 100 }
          : type === 'script'
            ? { operation: 'identity' }
            : type === 'condition'
              ? { rule: { op: 'eq', path: ['ok'], value: true } }
              : {}
  return {
    id,
    kind: 'task',
    executor: type,
    idempotent: type !== 'agent' && type !== 'verify',
    config,
    ...(['agent', 'verify'].includes(type) ? { timeoutMs: 300_000 } : {}),
  }
}
export function inferType(node: NodeDefinition): StudioNodeType {
  if (node.kind === 'approval') return 'approval'
  return nodeTypeSchema.safeParse(node.executor).data ?? 'task'
}
export function emptyDocument(id: string, name = '未命名工作流'): WorkflowDocument {
  const start = defaultNode('start', 'start'),
    end = defaultNode('end', 'end')
  return {
    name,
    version: 0,
    definition: { id, nodes: [start, end], edges: [{ from: 'start', to: 'end' }] },
    layout: {
      nodes: { start: { x: 100, y: 60 }, end: { x: 100, y: 240 } },
      viewport: { x: 0, y: 0, zoom: 1 },
      direction: 'TB',
    },
    meta: { start: { type: 'start', title: '开始' }, end: { type: 'end', title: '结束' } },
  }
}
/** Condition 的两个 Handle 直接编码为 Core when 规则；其他条件原样保留。 */
export function branchRule(handle: string | null | undefined) {
  return handle === 'true' || handle === 'false'
    ? { op: 'eq' as const, path: ['result'], value: handle === 'true' }
    : undefined
}
export function edgeHandle(edge: EdgeDefinition, type: StudioNodeType): string {
  return type === 'condition' &&
    edge.when?.op === 'eq' &&
    edge.when.path.length === 1 &&
    edge.when.path[0] === 'result' &&
    typeof edge.when.value === 'boolean'
    ? String(edge.when.value)
    : 'out'
}
/** 属性编辑和整图校验共用直接上游字段规则，未完成画布也可检查本节点。 */
export function validateAgentBindings(
  nodeId: string,
  config: z.infer<typeof agentConfigSchema>,
  nodes: NodeDefinition[],
  edges: EdgeDefinition[],
) {
  for (const binding of config.bindings) {
    if (binding.source !== 'upstream') continue
    const parent = nodes.find((node) => node.id === binding.nodeId)
    if (!parent || !edges.some((e) => e.from === binding.nodeId && e.to === nodeId))
      throw Error('变量必须引用直接上游节点：' + binding.name)
    if (parent.executor === 'agent' && binding.path.length) {
      const key = binding.path[0]
      if (
        ![
          'text',
          'structured',
          'finishReason',
          'steps',
          'model',
          'role',
          'usage',
          'tools',
          'toolResults',
          'nativeSearch',
          'network',
          'maxOutputTokens',
          'evidence',
        ].includes(String(key))
      )
        throw Error('未知 Agent 输出字段：' + binding.name)
      if (key === 'structured') {
        const fields = agentConfigSchema.parse(parent.config ?? {}).outputFields
        if (
          !fields.length ||
          (binding.path.length > 1 && !fields.some((field) => field.name === binding.path[1])) ||
          binding.path.length > 2
        )
          throw Error('未知结构化输出字段：' + binding.name)
      }
    }
  }
}
/** 后端保存与前端运行前共用校验；不允许布局引用其他节点。 */
export function validateDocument(input: unknown): ParsedDocument {
  const doc = documentSchema.parse(input)
  compileGraph(doc.definition)
  const ids = new Set(doc.definition.nodes.map((n) => n.id))
  for (const key of [...Object.keys(doc.layout.nodes), ...Object.keys(doc.meta)])
    if (!ids.has(key)) throw Error('布局引用未知节点：' + key)
  for (const n of doc.definition.nodes) {
    const m = doc.meta[n.id]
    if (!m || !doc.layout.nodes[n.id]) throw Error('缺少节点布局或名称：' + n.id)
    if (m.type !== inferType(n)) throw Error('节点类型与执行器不一致：' + n.id)
    if (
      n.kind === 'task' &&
      (!nodeTypeSchema.safeParse(n.executor).success || n.executor === 'approval')
    )
      throw Error('Studio 未注册执行器：' + n.executor)
    if (m.type === 'approval' && (n.retry || n.timeoutMs)) throw Error('审批不支持重试和超时')
    if (m.type === 'condition') {
      const config = conditionConfigSchema.parse(n.config ?? {})
      if (
        config.source &&
        !doc.definition.edges.some((e) => e.from === config.source && e.to === n.id)
      )
        throw Error('条件来源必须是直接上游节点：' + n.id)
    }
    if (m.type === 'agent') {
      const config = agentConfigSchema.parse(n.config ?? {})
      validateAgentBindings(n.id, config, doc.definition.nodes, doc.definition.edges)
      n.config = config
      if (n.idempotent || n.retry)
        throw Error('真实 Agent 不允许配置自动重试，避免重复计费及工具调用')
    }
    if (m.type === 'verify') {
      const config = verifyConfigSchema.parse(n.config ?? {})
      if (
        config.source &&
        !doc.definition.edges.some((e) => e.from === config.source && e.to === n.id)
      )
        throw Error('验收来源必须是直接上游节点：' + n.id)
      if (!doc.definition.edges.some((e) => e.to === n.id))
        throw Error('验收节点必须连接待核验产物')
      if (config.mode === 'judge' && config.evidenceSource) {
        const evidence = doc.definition.nodes.find((n) => n.id === config.evidenceSource)
        if (
          !evidence ||
          evidence.executor !== 'agent' ||
          !hasNetworkTools(evidence.config) ||
          !doc.definition.edges.some((e) => e.from === evidence.id && e.to === n.id)
        )
          throw Error('证据来源必须是已授权网络工具的直接上游 Agent：' + n.id)
      }
      if (config.rework) {
        const target = doc.definition.nodes.find((node) => node.id === config.rework!.target)
        if (
          !target ||
          target.executor !== 'agent' ||
          hasReplayRestrictedTools(target.config) ||
          !doc.definition.edges.some((e) => e.from === target.id && e.to === n.id)
        )
          throw Error('自动返工目标必须为直接上游的无网页工具 Agent：' + n.id)
      }
      if (n.retry || (config.mode === 'judge' && n.idempotent))
        throw Error('验收节点不自动重试，Judge 不可声明幂等')
    }
    if (m.type === 'demo-agent') legacyDemoAgentConfigSchema.parse(n.config ?? {})
    if (m.type === 'read-webpage')
      z.strictObject({ manualOnly: z.literal(true).optional() }).parse(n.config ?? {})
    if (m.type === 'script') scriptConfigSchema.parse(n.config ?? {})
    if (m.type === 'task' && n.executor === 'task') taskConfigSchema.parse(n.config ?? {})
  }
  for (const e of doc.definition.edges) {
    const source = doc.meta[e.from]!,
      target = doc.meta[e.to]!
    if (source.type === 'end' || target.type === 'start')
      throw Error('开始节点不能有入边，结束节点不能有出边')
    if (source.type === 'condition' && edgeHandle(e, source.type) === 'out')
      throw Error('条件节点必须使用 true 或 false 分支')
  }
  return doc
}

/** 保留运行冻结定义及布局；旧记录无布局时仅生成显示布局。 */
export function runDocument(run: WorkflowRun): WorkflowDocument {
  const frozen = documentSchema.safeParse(run.metadata)
  if (frozen.success) return { ...frozen.data, definition: run.definition }
  return {
    name: run.definition.id,
    version: 0,
    definition: run.definition,
    layout: {
      nodes: Object.fromEntries(
        run.definition.nodes.map((n, index) => [
          n.id,
          { x: (index % 4) * 290, y: Math.floor(index / 4) * 160 },
        ]),
      ),
      viewport: { x: 0, y: 0, zoom: 1 },
      direction: 'LR',
    },
    meta: Object.fromEntries(
      run.definition.nodes.map((n) => [n.id, { title: n.id, type: inferType(n) }]),
    ),
  }
}
