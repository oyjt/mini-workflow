import { isDeepStrictEqual } from 'node:util'
import type { Condition, EdgeDefinition, JsonValue, NodeRun } from './types.ts'
import { isTerminal } from './state.ts'

/** 安全读取有限 JSON 路径。拒绝原型相关名称，仅检查对象的自有属性。 */
export function readPath(
  value: JsonValue,
  path: readonly (string | number)[],
): { found: boolean; value?: JsonValue } {
  let current: JsonValue = value
  for (const key of path) {
    if (['__proto__', 'constructor', 'prototype'].includes(String(key))) return { found: false }
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, key)) {
      return { found: false }
    }
    if (Array.isArray(current)) {
      if (
        !(typeof key === 'number' && Number.isInteger(key)) &&
        !/^(0|[1-9]\d*)$/.test(String(key))
      )
        return { found: false }
      const next = current[Number(key)]
      if (next === undefined) return { found: false }
      current = next
    } else {
      const next = current[String(key)]
      if (next === undefined) return { found: false }
      current = next
    }
  }
  return { found: true, value: current }
}

/** 缺失路径不匹配 eq/ne，exists 仅检查是否存在（null 也存在）。 */
export function conditionsMatch(condition: Condition, output: JsonValue): boolean {
  const result = readPath(output, condition.path)
  if (condition.op === 'exists') return result.found
  if (!result.found) return false
  const equal = isDeepStrictEqual(result.value, condition.value)
  return condition.op === 'eq' ? equal : !equal
}

export type EdgeState = 'pending' | 'success' | 'failure' | 'skip'

/** 来源成功后才计算条件；失败的来源保守视为失败依赖。 */
export function edgeState(edge: EdgeDefinition, source: NodeRun): EdgeState {
  if (!isTerminal(source.status)) return 'pending'
  if (source.status === 'skipped') return 'skip'
  if (source.status !== 'succeeded') return 'failure'
  return !edge.when || conditionsMatch(edge.when, source.output ?? null) ? 'success' : 'skip'
}
