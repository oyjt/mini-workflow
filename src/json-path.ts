import type { JsonValue } from './types.ts'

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
