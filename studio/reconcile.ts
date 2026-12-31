import { readPath } from '../src/json-path.ts'
import type { JsonValue, ParsedWorkflow, ParsedNode } from '../src/types.ts'
import { agentConfigSchema } from './agent.ts'

export type JsonPath = readonly (string | number)[]

export function bindingPaths(
  definition: ParsedWorkflow,
  source: string,
  targets: ReadonlySet<string>,
) {
  return definition.nodes.flatMap((node) => {
    if (node.executor !== 'agent' || !targets.has(node.id)) return []
    const config = agentConfigSchema.safeParse(node.config).data
    return (config?.bindings ?? [])
      .filter((binding) => binding.source === 'upstream' && binding.nodeId === source)
      .map((binding) => binding.path)
  })
}

export function formatPaths(paths: readonly JsonPath[]) {
  return [...new Set(paths.map((path) => path.join('.') || '根'))].join('、')
}

export function validateReconcileOutput(
  value: JsonValue,
  required: readonly JsonPath[],
  source?: Pick<ParsedNode, 'executor' | 'config'>,
) {
  // 普通 JSON 任务允许 null（含根路径绑定）；Agent 成功产物至少符合已声明的内容协议。
  if (source?.executor === 'agent') {
    const config = agentConfigSchema.safeParse(source.config ?? {}).data
    const text = readPath(value, ['text']).value
    if (typeof text !== 'string' || !text.trim())
      return {
        ok: false,
        reason: 'agent_output',
        message: 'Agent 核实输出必须包含非空 text 字符串，请填写真实产物。',
      } as const
    const fields = config?.outputFields ?? []
    // 人工只补录产品正文及声明字段；模型、计量、网络和工具回执始终由执行器提供。
    if (
      value === null ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).some((key) => key !== 'text' && (key !== 'structured' || !fields.length))
    )
      return {
        ok: false,
        reason: 'agent_output',
        message: '人工核实仅允许正文 text 与声明的 structured 字段，不能补录工具回执、来源或用量。',
      } as const
    if (fields.length) {
      const structured = readPath(value, ['structured']).value
      if (
        !structured ||
        typeof structured !== 'object' ||
        Array.isArray(structured) ||
        Object.keys(structured).length !== fields.length ||
        fields.some((field) => typeof readPath(structured, [field.name]).value !== 'string')
      )
        return {
          ok: false,
          reason: 'agent_output',
          message:
            'Agent 核实输出的 structured 必须包含声明的字符串字段：' +
            fields.map((f) => f.name).join('、'),
        } as const
    }
  }
  const missing = required.filter((path) => !readPath(value, path).found)
  if (missing.length)
    return {
      ok: false,
      reason: 'missing',
      message: '核实输出缺少下游所需字段：' + formatPaths(missing),
    } as const
  return { ok: true, value } as const
}
