import { isDeepStrictEqual } from 'node:util'
import type { Condition, EdgeDefinition, JsonValue, NodeRun } from './types.ts'
import { isTerminal } from './state.ts'
import { readPath } from './json-path.ts'

export { readPath }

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
