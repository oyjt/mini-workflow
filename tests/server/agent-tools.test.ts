import { it, expect } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { executeAgent } from '../../server/ai.ts'
import { calculate, attachmentInput, readAuthorizedFile } from '../../server/tools.ts'
import { agentConfigSchema } from '../../studio/agent.ts'
import type { ExecutorContext } from '../../src/types.ts'
const usage = {
  inputTokens: { total: 2, noCache: 2, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
}
const answer = (text = '结果') => ({
  content: [{ type: 'text' as const, text }],
  finishReason: { unified: 'stop' as const, raw: 'stop' },
  usage,
  warnings: [],
})
const call = (toolName: string, input: unknown) => ({
  content: [
    { type: 'tool-call' as const, toolCallId: 'call', toolName, input: JSON.stringify(input) },
  ],
  finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' },
  usage,
  warnings: [],
})
const ctx = (
  config: ExecutorContext['config'],
  input: ExecutorContext['input'] = '任务',
): ExecutorContext => ({
  runId: 'r',
  nodeId: 'a',
  attempt: 1,
  idempotencyKey: 'r:a',
  upstream: {},
  config,
  input,
  signal: new AbortController().signal,
})

it('工具白名单、旧字段显式 true、重复/混合/未知权限拒绝，Reviewer 无工具', () => {
  expect(agentConfigSchema.parse({ allowReadWebpage: true, allowWebSearch: false }).tools).toEqual([
    'readWebpage',
  ])
  expect(agentConfigSchema.parse({ allowReadWebpage: false }).tools).toEqual([])
  expect(agentConfigSchema.parse({ allowReadWebpage: true, allowWebSearch: true })).toMatchObject({
    webpageScope: 'inputOnly',
    tools: ['webSearch', 'readWebpage'],
  })
  expect(agentConfigSchema.parse({}).tools).toEqual([])
  for (const value of [
    { tools: ['shell'] },
    { tools: ['calculator', 'calculator'] },
    { tools: [], allowWebSearch: true },
    { allowWebSearch: 'true' },
    { role: 'reviewer', tools: ['calculator'] },
  ])
    expect(agentConfigSchema.safeParse(value).success).toBe(false)
  expect(agentConfigSchema.parse(agentConfigSchema.parse({ allowWebSearch: true })).tools).toEqual([
    'webSearch',
  ])
})
it('确定性计算范围、附件名称与当前运行隔离', () => {
  expect(calculate({ operation: 'percentage', values: [200, 15] }).result).toBe(30)
  expect(calculate({ operation: 'average', values: [2, 6] }).result).toBe(4)
  expect(calculate({ operation: 'add', values: [4, 6] }).result).toBe(10)
  expect(() => calculate({ operation: 'divide', values: [1, 0] })).toThrow(/零/)
  expect(() => calculate({ operation: 'sum', values: [Infinity] })).toThrow()
  const files = attachmentInput({ task: '分析', attachments: [{ name: 'data.csv', text: 'a,b' }] })
  expect(readAuthorizedFile(files, 'data.csv').text).toBe('a,b')
  for (const name of ['../data.csv', '/tmp/data.csv', 'other.csv'])
    expect(() => readAuthorizedFile(files, name)).toThrow(/授权/)
  expect(() =>
    attachmentInput({ task: '分析', attachments: [{ name: 'x.pdf', text: 'fake' }] }),
  ).toThrow()
  expect(() =>
    attachmentInput({ task: '分析', attachments: [{ name: 'x.txt', text: 'a'.repeat(32001) }] }),
  ).toThrow()
})
it('真实 SDK 工具循环只暴露已授权工具，附件正文不自动进入未授权 Agent 或原生搜索', async () => {
  const input = {
    task: '分析',
    attachments: [{ name: 'data.csv', text: 'attachment-private-marker' }],
  }
  const noTools = new MockLanguageModelV4({ doGenerate: answer() })
  await executeAgent(noTools, ctx({}, input))
  expect(JSON.stringify(noTools.doGenerateCalls)).not.toContain('attachment-private-marker')
  expect(noTools.doGenerateCalls[0]?.tools ?? []).toHaveLength(0)
  const read = new MockLanguageModelV4({
    doGenerate: [call('read_file', { name: 'data.csv' }), answer()],
  })
  const result = await executeAgent(read, ctx({ tools: ['readFile'] }, input))
  expect(result.toolResults).toMatchObject([
    { name: 'read_file', status: 'succeeded', output: { name: 'data.csv', read: true } },
  ])
  expect(JSON.stringify(read.doGenerateCalls[1]?.prompt)).toContain('attachment-private-marker')
  expect(JSON.stringify(result.toolResults)).not.toContain('attachment-private-marker')
  const search = new MockLanguageModelV4({ provider: 'anthropic.messages', doGenerate: answer() })
  await expect(
    executeAgent(search, ctx({ tools: ['webSearch'], webProvider: 'tavily' }, input)),
  ).rejects.toMatchObject({
    failure: { code: 'tool_configuration' },
  })
  expect(search.doGenerateCalls).toHaveLength(0)
  await expect(
    executeAgent(search, ctx({ allowReadWebpage: true, allowWebSearch: true }, '公开主题')),
  ).rejects.toMatchObject({ failure: { code: 'tool_configuration' } })
  expect(search.doGenerateCalls).toHaveLength(0)
  const calculator = new MockLanguageModelV4({
    doGenerate: [
      call('calculator', { operation: 'sum', values: [1, 2, 3] }),
      answer('实际计算结果为6'),
    ],
  })
  expect(
    (await executeAgent(calculator, ctx({ tools: ['calculator'] }))).toolResults,
  ).toMatchObject([{ name: 'calculator', status: 'succeeded', output: { result: 6 } }])
  const calc = new MockLanguageModelV4({
    doGenerate: [call('calculator', { operation: 'divide', values: [3, 0] }), answer('假成功')],
  })
  await expect(executeAgent(calc, ctx({ tools: ['calculator'] }))).rejects.toMatchObject({
    failure: { code: 'tool_error' },
  })
})
it('未验证 extractor 不请求模型，授权 code interpreter 无实际执行不得假装成功', async () => {
  const model = new MockLanguageModelV4({
    provider: 'anthropic.messages',
    doGenerate: answer('模型猜测的结果'),
  })
  await expect(
    executeAgent(model, ctx({ tools: ['webFetch'] }, 'https://example.com')),
  ).rejects.toMatchObject({
    failure: { code: 'tool_configuration' },
  })
  expect(model.doGenerateCalls).toHaveLength(0)
  await expect(
    executeAgent(model, ctx({ tools: ['codeInterpreter'] }, '计算')),
  ).rejects.toMatchObject({ failure: { code: 'tool_configuration' } })
  await expect(
    executeAgent(
      model,
      ctx(
        { tools: ['codeInterpreter'] },
        { task: '分析', attachments: [{ name: 'secret.txt', text: 'private' }] },
      ),
    ),
  ).rejects.toMatchObject({ failure: { code: 'tool_configuration' } })
  expect(model.doGenerateCalls).toHaveLength(0)
})
