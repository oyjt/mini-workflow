import { it, expect } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { buildBuiltinDocument, generateWorkflow, executeAgent } from '../../server/ai.ts'
import { agentConfigSchema } from '../../studio/agent.ts'
import { taskTools } from '../../studio/templates.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { createRegistry } from '../../server/executors.ts'
import type { ExecutorContext } from '../../src/types.ts'
const usage = {
  inputTokens: { total: 2, noCache: 2, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
}
const answer = (text: string) => ({
  content: [{ type: 'text' as const, text }],
  finishReason: { unified: 'stop' as const, raw: 'stop' },
  usage,
  warnings: [],
})
const url = 'https://example.com/news'
const issue = '请生成一篇有关小米汽车近期公开事实的公众号文章'
const source = {
  type: 'source' as const,
  sourceType: 'url' as const,
  id: 'source',
  url,
  title: '测试材料',
}
const fixture = (withSource: boolean, articleUrl = url) =>
  new MockLanguageModelV4({
    provider: 'mini-workflow.chat',
    doGenerate: async (options) => {
      const last = options.prompt.at(-1)
      const part = last?.role === 'user' && last.content.find((p) => p.type === 'text')
      const payload = part && part.type === 'text' ? JSON.parse(part.text) : {}
      const schema =
        options.responseFormat?.type === 'json'
          ? (options.responseFormat.schema as { properties?: Record<string, unknown> })
          : undefined
      if (schema?.properties?.agents)
        return answer(
          JSON.stringify({
            name: '小米文章流程',
            agents: payload.template.nodes
              .filter((n: { meta: { type: string } }) => n.meta.type === 'agent')
              .map((n: { definition: { id: string }; meta: { title: string } }) => ({
                id: n.definition.id,
                title: n.meta.title,
                prompt: '使用真实材料，不生成未经证实的断言',
              })),
          }),
        )
      if (schema?.properties?.checks)
        return answer(
          JSON.stringify({
            checks: payload.criteria.map((_: unknown, criterionId: number) => ({
              criterionId,
              passed: true,
              reason: '检查完成',
              evidence: '测试材料',
            })),
          }),
        )
      if (JSON.stringify(options.providerOptions ?? {}).includes('enable_search'))
        return {
          ...answer('测试材料。模型自己构造 https://fake.example/a'),
          content: [
            { type: 'text', text: '测试材料和 https://fake.example/a' },
            ...(withSource ? [source] : []),
          ],
        }
      return answer('测试材料：根据已提供资料分析，出处 ' + articleUrl)
    },
  })
it('公众号事实工作流真实生成、仅研究节点授权并传递冻结来源；纯润色无网络', async () => {
  const model = fixture(true)
  const doc = await generateWorkflow(model, issue)
  const agents = doc.definition.nodes
    .filter((n) => n.executor === 'agent')
    .map((n) => ({ id: n.id, config: agentConfigSchema.parse(n.config) }))
  expect(agents.find((a) => a.id === 'facts')?.config.tools).toEqual(['webSearch', 'readWebpage'])
  expect(agents.filter((a) => a.id !== 'facts').every((a) => a.config.tools.length === 0)).toBe(
    true,
  )
  expect(agents.find((a) => a.id === 'revision')?.config.bindings).toContainEqual({
    name: 'evidence',
    source: 'upstream',
    nodeId: 'facts',
    path: ['evidence'],
  })
  expect(doc.definition.nodes.find((n) => n.id === 'verify')?.config).toMatchObject({
    source: 'revision',
    evidenceSource: 'facts',
    rework: { target: 'revision', maxRounds: 2 },
  })
  expect(taskTools('仅润色小米汽车公众号文稿，不联网')).toEqual([])
  const pure = buildBuiltinDocument('content', true, '仅润色现有小米汽车文章')
  expect(pure.definition.nodes.some((n) => n.id === 'facts')).toBe(false)
  const reads: string[] = []
  const engine = new WorkflowEngine(
    createRegistry(model, async (u) => {
      reads.push(u)
      return {
        url: u,
        title: '测试材料',
        text: '测试材料为非真实模型测试，具体事实未知',
        truncated: false,
      }
    }),
  )
  const run = await engine.execute(engine.createRun(doc.definition, issue))
  expect(run.status).toBe('succeeded')
  expect(reads).toEqual([url])
  expect(run.nodes.facts?.output).toMatchObject({
    evidence: [{ url, status: 'verified', publishedAt: null }],
    nativeSearch: { status: 'sources' },
  })
  expect(run.nodes.verify?.output).toMatchObject({ passed: true })
})
it('原生工具仅给线索、或文章杜撰来源，均不能通过事实验收；未支持的模型真实拒绝', async () => {
  for (const [model, kind] of [
    [fixture(false), 'missing_evidence'],
    [fixture(true, 'https://fake.example/a'), 'invalid_evidence'],
  ] as const) {
    const engine = new WorkflowEngine(
      createRegistry(model, async (u) => ({
        url: u,
        title: '测试材料',
        text: '测试材料',
        truncated: false,
      })),
    )
    const doc = buildBuiltinDocument('content', true, issue)
    const run = await engine.execute(engine.createRun(doc.definition, issue))
    expect(run.status).toBe('failed')
    expect(run.nodes.verify?.failure).toMatchObject({
      code: 'acceptance_failed',
      detail: { failureKind: kind },
    })
  }
  const unsupported = new MockLanguageModelV4({ doGenerate: answer('假资料') })
  const context: ExecutorContext = {
    runId: 'r',
    nodeId: 'f',
    attempt: 1,
    idempotencyKey: 'r:f',
    upstream: {},
    config: { tools: ['webSearch', 'readWebpage'] },
    input: issue,
    signal: new AbortController().signal,
  }
  await expect(executeAgent(unsupported, context)).rejects.toMatchObject({
    failure: { code: 'tool_configuration' },
  })
  expect(unsupported.doGenerateCalls).toHaveLength(0)
})
