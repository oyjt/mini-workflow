import { it, expect } from 'vitest'
import { ToolLoopAgent, isStepCount, tool } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { z } from 'zod'
import { createAgentExecutor } from '../examples/ai-sdk-executor.ts'
import { ExecutorRegistry, WorkflowEngine } from '../src/index.ts'

it('独立 AI SDK Executor 使用真实 ToolLoopAgent + 本地 mock 工具循环，不调用网络模型', async () => {
  const usage = {
    inputTokens: { total: 3, noCache: 3, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 2, text: 2, reasoning: undefined },
  }
  const model = new MockLanguageModelV4({
    doGenerate: [
      {
        content: [
          { type: 'tool-call', toolCallId: 'test-sum', toolName: 'sum', input: '{"a":27,"b":34}' },
        ],
        finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
        usage,
        warnings: [],
      },
      {
        content: [{ type: 'text', text: '61' }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage,
        warnings: [],
      },
    ],
  })
  const agent = new ToolLoopAgent({
    model,
    stopWhen: isStepCount(4),
    tools: {
      sum: tool({
        description: '求和',
        inputSchema: z.object({ a: z.number(), b: z.number() }),
        execute: async ({ a, b }) => a + b,
      }),
    },
  })
  const registry = new ExecutorRegistry().register('agent', createAgentExecutor(agent))
  const engine = new WorkflowEngine(registry)
  const run = await engine.execute(
    engine.createRun(
      { id: 'ai', nodes: [{ id: 'calculate', executor: 'agent' }], edges: [] },
      { goal: '27+34' },
    ),
  )
  expect(run.status).toBe('succeeded')
  expect(run.nodes.calculate?.output).toEqual({ text: '61' })
  expect(model.doGenerateCalls).toHaveLength(2)
  expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toContain('61')
})
