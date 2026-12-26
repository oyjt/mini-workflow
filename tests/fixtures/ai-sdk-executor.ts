import { type NodeExecutor } from '../../src/index.ts'

interface TextAgent {
  generate(options: { prompt: string; abortSignal: AbortSignal }): Promise<{ text: string }>
}

/** AI SDK 只是可选示例的执行器：核心无需导入 AI SDK，也不负责模型/工具循环。 */
export function createAgentExecutor(agent: TextAgent): NodeExecutor {
  return async (ctx) => {
    const result = await agent.generate({
      prompt: JSON.stringify({
        goal: ctx.input,
        node: ctx.nodeId,
        config: ctx.config,
        upstream: ctx.upstream,
      }),
      abortSignal: ctx.signal,
    })
    return { text: result.text }
  }
}
