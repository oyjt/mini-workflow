import { z } from 'zod'
import { idSchema, pathSchema } from '../src/schema.ts'

/** 共享的角色/技能目录只包含静态提示词，不授予工具或文件权限。 */
export const roles = {
  general: { label: '通用 Agent', instruction: '按指定任务输出明确可核验的产物。' },
  analyst: { label: '需求分析师', instruction: '明确目标、范围、约束、验收标准和待确认项。' },
  architect: { label: '架构设计师', instruction: '给出接口、模块边界、数据流和技术取舍。' },
  developer: {
    label: '开发工程师',
    instruction: '提供实现建议、代码片段和明确的测试步骤，区分建议与已执行事实。',
  },
  researcher: {
    label: '研究员',
    instruction: '根据给定数据提炼结论，区分事实、推断、缺失证据和来源。',
  },
  writer: { label: '内容创作者', instruction: '面向指定读者组织内容，使用清晰结构和准确事实。' },
  reviewer: {
    label: '独立审查员',
    instruction:
      '独立审查输入产物，不参与原工作；按严重度列出定位、问题、依据和修复建议，无证据不得编造问题。',
  },
} as const
export const skills = {
  requirements: {
    label: '需求分析',
    instruction: '提取功能性目标、非功能性约束、边界条件和验收清单。',
  },
  architecture: {
    label: '架构设计',
    instruction: '对比可行方案，不引入无必要的依赖，说明模块契约及风险。',
  },
  'code-review': {
    label: '代码审查',
    instruction: '检查正确性、边界、安全和可维护性；报告必须引用提供的代码或差异。',
  },
  'test-design': {
    label: '测试设计',
    instruction: '设计关键正常、异常、边界及回归测试；不要声称运行了未运行的测试。',
  },
  'source-check': {
    label: '证据核对',
    instruction: '从已提供正文提取证据，引用真实来源，明确不确定性。',
  },
  'content-edit': { label: '内容编辑', instruction: '检查事实、结构、受众、重复及语言自然度。' },
} as const

export const roleSchema = z.enum(
  Object.keys(roles) as [keyof typeof roles, ...(keyof typeof roles)[]],
)
export const skillSchema = z.enum(
  Object.keys(skills) as [keyof typeof skills, ...(keyof typeof skills)[]],
)
export const modelIdSchema = z.string().trim().min(1).max(160)
export const fieldPathSchema = pathSchema.refine(
  (path) => path.every((key) => !['__proto__', 'constructor', 'prototype'].includes(String(key))),
  '禁止原型字段',
)
export const bindingSchema = z.discriminatedUnion('source', [
  z.strictObject({ name: idSchema, source: z.literal('input'), path: fieldPathSchema }),
  z.strictObject({
    name: idSchema,
    source: z.literal('upstream'),
    nodeId: idSchema,
    path: fieldPathSchema,
  }),
])
export const outputFieldSchema = z.strictObject({
  name: idSchema,
  description: z.string().trim().min(1).max(500),
})
// undefined 继承模型/全局预算，null 显式使用 SDK/Provider 默认。
export const outputTokenBudgetSchema = z.int().min(128).max(1_000_000).nullable()
export const toolNames = [
  'webSearch',
  'webFetch',
  'codeInterpreter',
  'readWebpage',
  'readFile', // 停用权限，仅用于历史定义读取与明确拒绝。
  'calculator',
] as const
export const activeToolNames = ['webSearch', 'webFetch', 'readWebpage', 'calculator'] as const
export type ActiveAgentTool = (typeof activeToolNames)[number]
export const toolNameSchema = z.enum(toolNames)
export type AgentTool = z.infer<typeof toolNameSchema>
export const toolLabels: Record<AgentTool, string> = {
  webSearch: 'Tavily 搜索',
  webFetch: 'Tavily 网页提取',
  codeInterpreter: '旧远程代码解释器（已停用）',
  readWebpage: '本地读取指定公开网页',
  readFile: '旧文本附件（已停用）',
  calculator: '确定性计算器',
}

/** 只读旧定义：仅显式 true 授权；禁止新旧字段混用形成歧义。 */
function normalizeLegacyTools(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  if (
    'tools' in raw &&
    Array.isArray(raw.tools) &&
    !Object.hasOwn(raw, 'allowReadWebpage') &&
    !Object.hasOwn(raw, 'allowWebSearch')
  )
    return { ...raw, tools: raw.tools.map((t) => (t === 'webExtractor' ? 'webFetch' : t)) }
  const { allowReadWebpage, allowWebSearch, ...rest } = raw as Record<string, unknown>
  if (!Object.hasOwn(raw, 'allowReadWebpage') && !Object.hasOwn(raw, 'allowWebSearch')) return raw
  if (
    Object.hasOwn(raw, 'tools') ||
    (allowReadWebpage !== undefined && typeof allowReadWebpage !== 'boolean') ||
    (allowWebSearch !== undefined && typeof allowWebSearch !== 'boolean')
  )
    return raw
  return {
    ...rest,
    ...(allowReadWebpage === true ? { webpageScope: 'inputOnly' } : {}),
    tools: [
      ...(allowWebSearch === true ? ['webSearch'] : []),
      ...(allowReadWebpage === true ? ['readWebpage'] : []),
    ],
  }
}
export const agentConfigSchema = z.preprocess(
  normalizeLegacyTools,
  z
    .strictObject({
      prompt: z.string().max(20000).default(''),
      role: roleSchema.default('general'),
      skills: z.array(skillSchema).max(8).default([]),
      localSkills: z.array(idSchema).max(8).default([]),
      bindings: z.array(bindingSchema).max(32).default([]),
      outputFields: z.array(outputFieldSchema).max(12).default([]),
      revision: z.strictObject({ feedback: z.string().max(4000), previous: z.json() }).optional(),
      maxOutputTokens: outputTokenBudgetSchema.optional(),
      systemPrompt: z.string().max(8000).default(''),
      model: modelIdSchema.optional(),
      maxSteps: z.int().min(1).max(8).default(4),
      tools: z.array(toolNameSchema).max(toolNames.length).default([]),
      // 旧网页授权只允许输入 URL，惰性迁移不能扩展为搜索来源。
      webpageScope: z.literal('inputOnly').optional(),
      // 旧模型原生联网权限不自动授予外部服务。
      webProvider: z.literal('tavily').optional(),
    })
    .superRefine((config, ctx) => {
      for (const [path, names] of [
        ['bindings', config.bindings.map((b) => b.name)],
        ['outputFields', config.outputFields.map((f) => f.name)],
        ['localSkills', config.localSkills],
      ] as const)
        if (new Set(names).size !== names.length)
          ctx.addIssue({ code: 'custom', path: [path], message: '名称不可重复' })
      if (new Set(config.skills).size !== config.skills.length)
        ctx.addIssue({ code: 'custom', path: ['skills'], message: '技能不可重复' })
      if (new Set(config.tools).size !== config.tools.length)
        ctx.addIssue({ code: 'custom', path: ['tools'], message: '工具不可重复' })
      if (config.role === 'reviewer' && config.tools.length)
        ctx.addIssue({
          code: 'custom',
          path: ['tools'],
          message: '独立 Reviewer 仅审查已传入的产物，不使用工具',
        })
    }),
)

/** 联网工具可能计费；禁止自动或手动返工重放含联网权限的 Agent。 */
export function hasNetworkTools(config: unknown): boolean {
  const parsed = agentConfigSchema.parse(config)
  return (
    parsed.tools.includes('readWebpage') ||
    parsed.tools.includes('webSearch') ||
    parsed.tools.includes('webFetch')
  )
}

/** 远程执行有额外计费/副作用风险，不纳入自动或人工安全重放。 */
export function hasReplayRestrictedTools(config: unknown): boolean {
  return (
    hasNetworkTools(config) ||
    agentConfigSchema.parse(config).tools.some((t) => t === 'codeInterpreter' || t === 'readFile')
  )
}

export const reworkPolicySchema = z.strictObject({
  target: idSchema,
  maxRounds: z.int().min(1).max(3),
})
const assertBase = { label: z.string().trim().min(1).max(200), path: pathSchema }
export const assertionSchema = z.discriminatedUnion('op', [
  z.strictObject({ ...assertBase, op: z.literal('exists') }),
  z.strictObject({ ...assertBase, op: z.literal('non_empty') }),
  z.strictObject({ ...assertBase, op: z.literal('eq'), value: z.json() }),
  z.strictObject({ ...assertBase, op: z.literal('contains'), value: z.json() }),
  z.strictObject({
    ...assertBase,
    op: z.literal('min_length'),
    value: z.int().min(0).max(1000000),
  }),
  z.strictObject({
    ...assertBase,
    op: z.literal('max_length'),
    value: z.int().min(0).max(1000000),
  }),
])
export const verifyConfigSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('assert'),
    source: idSchema.optional(),
    rework: reworkPolicySchema.optional(),
    assertions: z.array(assertionSchema).min(1).max(20),
  }),
  z.strictObject({
    mode: z.literal('judge'),
    evidenceSource: idSchema.optional(),
    maxOutputTokens: outputTokenBudgetSchema.optional(),
    source: idSchema.optional(),
    rework: reworkPolicySchema.optional(),
    model: modelIdSchema.optional(),
    criteria: z.array(z.string().trim().min(1).max(500)).min(1).max(12),
  }),
])
export type VerifyConfig = z.infer<typeof verifyConfigSchema>
export type Assertion = z.infer<typeof assertionSchema>
export const defaultVerifyConfig: VerifyConfig = {
  mode: 'assert',
  assertions: [{ label: '产物不能为空', path: [], op: 'non_empty' }],
}

/** 只授予网页提取而未授权搜索的节点必须由用户提供网址；不从模型文本猜测链接。 */
export function requiresArticleInput(node: { executor?: string; config?: unknown }): boolean {
  if (node.executor === 'read-webpage') return true
  if (node.executor !== 'agent') return false
  const config = agentConfigSchema.safeParse(node.config).data
  return Boolean(config?.tools.includes('webFetch') && !config.tools.includes('webSearch'))
}

/** 历史原文补录快照不允许从普通入口重新运行。 */
export function requiresManualArticle(node: { executor?: string; config?: unknown }): boolean {
  return (
    node.executor === 'read-webpage' &&
    z.object({ manualOnly: z.literal(true) }).safeParse(node.config).success
  )
}
