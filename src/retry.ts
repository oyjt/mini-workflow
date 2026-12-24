import type { RetryPolicy } from './types.ts'

/** 执行器明确证明异常发生在副作用之前时，可以请求安全重试。 */
export class RetryableError extends Error {}
/** 外部效果或返回结果未知；非幂等执行必须进入人工核实。 */
export class UncertainExecutionError extends Error {}
export class TimeoutError extends Error {
  constructor() {
    super('节点执行超时')
  }
}

/** 第一次失败后的延迟为 initialDelayMs，随尝试次数指数增长并封顶。 */
export function retryDelay(policy: RetryPolicy | undefined, attempt: number): number {
  return Math.ceil(
    Math.min(
      policy?.maxDelayMs ?? 30000,
      (policy?.initialDelayMs ?? 100) * (policy?.multiplier ?? 2) ** Math.max(0, attempt - 1),
    ),
  )
}
export function hasRetryBudget(policy: RetryPolicy | undefined, attempt: number): boolean {
  return attempt < (policy?.maxAttempts ?? 1)
}
