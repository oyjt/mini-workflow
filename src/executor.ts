import { idSchema } from './schema.ts'
import type { NodeExecutor, NodeFailure } from './types.ts'

/** 可插拔执行器按名称注册，工作流快照不包含任何函数。 */
export class ExecutorRegistry {
  private readonly executors = new Map<string, NodeExecutor>()

  register(name: string, executor: NodeExecutor): this {
    idSchema.parse(name)
    if (this.executors.has(name)) throw Error('执行器重复注册：' + name)
    this.executors.set(name, executor)
    return this
  }

  get(name: string): NodeExecutor {
    const executor = this.executors.get(name)
    if (!executor) throw Error('未注册执行器：' + name)
    return executor
  }
}

/** 可信执行器通过可序列化失败详情报告业务问题；仍使用既有失败状态转换。 */
export class ExecutorFailure extends Error {
  readonly failure: NodeFailure
  constructor(message: string, failure: NodeFailure) {
    super(message)
    this.failure = failure
  }
}
