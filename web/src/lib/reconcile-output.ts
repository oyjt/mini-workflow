import { z } from 'zod'
import type { ParsedWorkflow, ParsedNode } from '../../../src/types.ts'
import { bindingPaths, validateReconcileOutput, type JsonPath } from '../../../studio/reconcile.ts'

// 浏览器只拦截单一无条件前驱的确定依赖，条件边与汇合由服务端调度规则判断。
export function requiredPaths(definition: ParsedWorkflow, source: string) {
  const targets = new Set<string>()
  const uncertain = new Set<string>()
  for (const edge of definition.edges) {
    if (edge.from === source && !edge.when) targets.add(edge.to)
    else uncertain.add(edge.to)
  }
  for (const id of uncertain) targets.delete(id)
  return bindingPaths(definition, source, targets)
}

export function checkReconcileOutput(
  text: string,
  required: readonly JsonPath[] = [],
  source?: Pick<ParsedNode, 'executor' | 'config'>,
) {
  if (!text.trim()) return { ok: false, reason: 'empty', message: '' } as const
  try {
    return validateReconcileOutput(z.json().parse(JSON.parse(text)), required, source)
  } catch {
    return { ok: false, reason: 'invalid', message: '核实输出必须是合法 JSON' } as const
  }
}
