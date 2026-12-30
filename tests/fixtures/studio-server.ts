// 仅供浏览器测试：通过真实 AI SDK 执行，模型及网页内容由可复现的测试数据提供。
import { MockLanguageModelV4 } from 'ai/test'
import { setTimeout as delay } from 'node:timers/promises'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp } from '../../server/app.ts'
import { createRegistry } from '../../server/executors.ts'
import { StudioStore } from '../../server/storage.ts'
import { validatePublicAddresses } from '../../server/webpage.ts'
import { WorkflowEngine } from '../../src/engine.ts'

const refinement = {
  name: '知识收集 AI 生成测试',
  agents: [{ id: 'summary', title: '知识总结', prompt: '总结正文' }],
}
function contentDeliveryFixture(options: Parameters<MockLanguageModelV4['doGenerate']>[0]) {
  const prompt = JSON.stringify(options.prompt)
  const part = options.prompt.at(-1)
  const user = part?.role === 'user' && part.content.find((item) => item.type === 'text')
  const schema =
    options.responseFormat?.type === 'json'
      ? (options.responseFormat.schema as { properties?: Record<string, unknown> })
      : undefined
  if (schema?.properties?.checks)
    return JSON.stringify({
      checks: JSON.parse(user && user.type === 'text' ? user.text : '{}').criteria.map(
        (_: unknown, criterionId: number) => ({
          criterionId,
          passed: true,
          reason: '修订证据存在',
          evidence: '最终修订版',
        }),
      ),
    })
  if (prompt.includes('修订与润色'))
    return '# 最终修订版\n\n依据独立审稿补充 DAG 依赖证据，明确未验证事项。'
  if (prompt.includes('审查文本结构')) return '独立审稿意见：补充 DAG 依赖证据'
  if (prompt.includes('按提纲')) return '初稿：DAG 文章'
  return '文章提纲'
}
function qualityFixture(options: Parameters<MockLanguageModelV4['doGenerate']>[0]) {
  const last = options.prompt.at(-1)
  const part = last?.role === 'user' && last.content.find((p) => p.type === 'text')
  const input = JSON.parse(part && part.type === 'text' ? part.text : '{}')
  const schema =
    options.responseFormat?.type === 'json'
      ? (options.responseFormat.schema as { properties?: Record<string, unknown> })
      : undefined
  const realUrl = JSON.stringify(options.prompt).includes('https://example.com/article')
    ? 'https://example.com/article'
    : 'https://example.com/evidence'
  if (schema?.properties?.agents)
    return [
      {
        type: 'text' as const,
        text: JSON.stringify({
          name: '公众号事实验收测试',
          agents: input.agents.map((n: { id: string; title: string }) => ({
            id: n.id,
            title: n.title,
            prompt: '只依据实际提供的测试材料',
          })),
        }),
      },
    ]
  if (
    schema?.properties?.checks &&
    (input.criteria as { criterion: string }[] | undefined)?.some(
      (c) => c.criterion === '产物满足任务中明确的要求',
    )
  )
    return [{ type: 'text' as const, text: '无效 Judge 输出 fixture' }]
  if (schema?.properties?.checks)
    return [
      {
        type: 'text' as const,
        text: JSON.stringify({
          checks: input.criteria.map((_: unknown, criterionId: number) => ({
            criterionId,
            passed: true,
            reason: '测试文章有证据',
            evidence: '测试文章',
          })),
        }),
      },
    ]
  const isWriter = JSON.stringify(options.prompt).includes('修订与润色')
  return [
    {
      type: 'text' as const,
      text:
        '测试文章：基于提供资料。来源 ' +
        (isWriter && !input.revision ? 'https://fake.example/unverified' : realUrl),
    },
  ]
}
let recoveryJudgeCalls = 0
const model = new MockLanguageModelV4({
  provider: 'anthropic.messages',
  doGenerate: async (options) => {
    const recoveryJudge = JSON.stringify(options.prompt).includes('P0_VERIFY_RETRY')
    const failingJudge = JSON.stringify(options.prompt).includes('P0_VERIFY_FAIL')
    if ((recoveryJudge && recoveryJudgeCalls++ === 0) || failingJudge)
      await delay(1000, undefined, { signal: options.abortSignal })
    if (JSON.stringify(options.prompt).includes('P0_RECONCILE_TIMEOUT'))
      await delay(1000, undefined, { signal: options.abortSignal })
    return {
      content: recoveryJudge
        ? [
            {
              type: 'text' as const,
              text: JSON.stringify({
                checks: [{ criterionId: 0, passed: true, reason: '正文存在', evidence: '正文' }],
              }),
            },
          ]
        : JSON.stringify(options.prompt).includes('TQ_FACTUAL') ||
            options.prompt.some(
              (message) =>
                message.role === 'user' &&
                message.content.some(
                  (part) => part.type === 'text' && part.text.includes('"status":"extracted"'),
                ),
            )
          ? qualityFixture(options)
          : [
              {
                type: 'text',
                text: JSON.stringify(options.prompt).includes('P0_TEST_LENGTH')
                  ? 'P0_TEST_SECRET_AUTHORIZATION'
                  : JSON.stringify(options.prompt).includes('P1_CONTENT_DELIVERY')
                    ? contentDeliveryFixture(options)
                    : options.responseFormat?.type === 'json'
                      ? JSON.stringify(refinement)
                      : JSON.stringify(options.prompt).includes('明确修改为完成')
                        ? '完成'
                        : '示例文章总结：DAG 节点在依赖满足时运行。',
              },
            ],
      finishReason: JSON.stringify(options.prompt).includes('P0_TEST_LENGTH')
        ? { unified: 'length', raw: 'length' }
        : { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 3, text: 3, reasoning: undefined },
      },
      warnings: [],
    }
  },
})
// 只在 E2E 进程内接管固定 Tavily URL；不需要真实密钥、不会调用付费服务。
const realFetch = globalThis.fetch
globalThis.fetch = async (target, init) => {
  const url = String(target)
  if (url === 'https://api.tavily.com/search') {
    return Response.json({
      results: [{ url: 'https://example.com/evidence', title: '来源', content: '测试搜索线索' }],
    })
  }
  if (url === 'https://api.tavily.com/extract') {
    const urls: string[] = JSON.parse(String(init?.body)).urls
    return Response.json({
      results: urls
        .filter((url) => !url.includes('ithome.com'))
        .map((url) => ({ url, raw_content: 'DAG 依赖驱动调度' })),
      failed_results: urls.filter((url) => url.includes('ithome.com')).map((url) => ({ url })),
    })
  }
  return realFetch(target, init)
}
const store = new StudioStore(process.env.STUDIO_DB ?? ':memory:')
const engine = new WorkflowEngine(
  createRegistry(
    model,
    async (url) => {
      if (url.startsWith('https://www.ithome.com/')) validatePublicAddresses(['198.18.1.83'])
      return { url, title: '文章', text: 'DAG 依赖驱动调度', truncated: false }
    },
    (id) => (id === 'fixture-reviewer' ? model : undefined),
  ),
  { store },
)
const app = createApp({ store, engine, model, modelIds: ['fixture-reviewer'] })
app.get('/api/*', (c) => c.json({ error: '接口不存在' }, 404))
app.use('/assets/*', serveStatic({ root: './web/dist' }))
app.get('*', serveStatic({ path: './web/dist/index.html' }))
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: Number(process.env.PORT ?? 3217) })
