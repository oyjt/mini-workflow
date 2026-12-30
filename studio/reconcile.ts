import { readPath } from '../src/json-path.ts'
import type { JsonValue, ParsedWorkflow } from '../src/types.ts'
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

export function validateReconcileOutput(value: JsonValue, required: readonly JsonPath[]) {
  if (value === null)
    return {
      ok: false,
      reason: 'null',
      message: '核实输出不能为 null，请填写实际输出，或选择授权一次重试/确认失败。',
    } as const
  const missing = required.filter((path) => !readPath(value, path).found)
  if (missing.length)
    return {
      ok: false,
      reason: 'missing',
      message: '核实输出缺少下游所需字段：' + formatPaths(missing),
    } as const
  return { ok: true, value } as const
}
