import { describe, expect, it } from 'vitest'
import { WorkflowEngine } from '../../src/engine.ts'
import { createRegistry } from '../../server/executors.ts'
import { buildBuiltinDocument } from '../../server/ai.ts'
import { agentConfigSchema } from '../../studio/agent.ts'
import type { JsonValue, NodeFailure } from '../../src/types.ts'
import { articleFallbackKind, isTavilyArticleFailure } from '../../studio/article-fallback.ts'

const network = { provider: 'tavily', extractRequests: 1 }
const fetchFailure = { id: 'tavily-failure', name: 'web_fetch', status: 'failed' }
const calculatorFailure = { name: 'calculator', status: 'failed' }

function knowledgeRun(failure: NodeFailure, search = false) {
  const engine = new WorkflowEngine(createRegistry(null))
  const url = 'https://example.com/article'
  const doc = buildBuiltinDocument('knowledge', false, url, true)
  if (search) {
    const read = doc.definition.nodes.find((node) => node.id === 'read')!
    read.config = { ...agentConfigSchema.parse(read.config), tools: ['webSearch', 'webFetch'] }
  }
  const run = engine.getRun(engine.createRun(doc.definition, search ? '研究主题' : url))
  run.status = 'failed'
  run.nodes.read!.status = 'failed'
  run.nodes.read!.failure = failure
  return run
}

describe('Tavily 原文降级入口', () => {
  it('仅网页提取导致节点终止时提供粘贴原文重试', () => {
    const run = knowledgeRun({
      code: 'tool_error',
      detail: { network, toolResults: [fetchFailure] },
    })
    expect(isTavilyArticleFailure(run)).toBe(true)
  })

  it('旧误计数回执仅在冻结任务有明确 URL 时显示，不扫描附件或任意字段', () => {
    const failure: NodeFailure = {
      code: 'tool_error',
      detail: { network, toolResults: [fetchFailure] },
    }
    const run = knowledgeRun(failure)
    const invalidInputs: JsonValue[] = [
      '公开主题',
      { forbidden: 'https://example.com/article' },
      { task: '研究', attachments: [{ name: 'a.txt', text: 'https://example.com/article' }] },
      { source: 'manual', text: '正文', url: 'https://example.com/article' },
      { url: 'not-a-url' },
    ]
    for (const input of invalidInputs) {
      run.input = input
      expect(isTavilyArticleFailure(run)).toBe(false)
    }
    run.input = { task: '总结 https://example.com/article https://example.com/second' }
    expect(isTavilyArticleFailure(run)).toBe(true)
    run.input = { url: 'https://example.com/article', task: '总结' }
    expect(isTavilyArticleFailure(run)).toBe(true)
    // 实际冻结节点输入存在时，应优先于根任务快照。
    run.nodes.read!.input = { input: '无网址', config: null, upstream: {} }
    expect(isTavilyArticleFailure(run)).toBe(false)
  })

  it('输入安全检查拒绝请求时不提供降级', () => {
    const run = knowledgeRun({
      code: 'tool_error',
      detail: { network: { ...network, extractRequests: 0 }, toolResults: [fetchFailure] },
    })
    expect(isTavilyArticleFailure(run)).toBe(false)
  })

  it('历史记录缺少网络回执时不推断提取失败', () => {
    const run = knowledgeRun({ code: 'tool_error', detail: { toolResults: [fetchFailure] } })
    expect(isTavilyArticleFailure(run)).toBe(false)
  })

  it('模型失败时即使有提取失败记录也不提供降级', () => {
    const run = knowledgeRun({
      code: 'model_error',
      detail: { network, toolResults: [fetchFailure] },
    })
    expect(isTavilyArticleFailure(run)).toBe(false)
  })

  it.each(['web_search', 'web_fetch'])('主题研究的 %s 失败不切换到原文模板', (name) => {
    const run = knowledgeRun(
      { code: 'tool_error', detail: { network, toolResults: [{ ...fetchFailure, name }] } },
      true,
    )
    expect(isTavilyArticleFailure(run)).toBe(false)
  })

  it('部分来源提取失败后其他工具导致终止时不提供降级', () => {
    const run = knowledgeRun({
      code: 'tool_error',
      detail: {
        network,
        toolResults: [
          { ...fetchFailure, id: 'tavily-extract-failed-1' },
          { name: 'web_fetch', status: 'succeeded' },
          calculatorFailure,
        ],
      },
    })
    expect(isTavilyArticleFailure(run)).toBe(false)
  })
})

it('本地真实读取失败才允许补录；无网址、权限拒绝、旧手动快照均不开放', () => {
  const run = knowledgeRun({
    code: 'tool_error',
    detail: { tool: 'read-webpage', reason: 'dns_error' },
  })
  run.definition.nodes.find((node) => node.id === 'read')!.executor = 'read-webpage'
  expect(articleFallbackKind(run)).toBe('local')
  run.nodes.read!.failure = {
    code: 'tool_error',
    detail: { tool: 'read-webpage', reason: 'blocked_address' },
  }
  expect(articleFallbackKind(run)).toBeNull()
  run.nodes.read!.failure = {
    code: 'input_error',
    detail: { tool: 'read-webpage', reason: 'invalid_input' },
  }
  expect(articleFallbackKind(run)).toBeNull()
  run.nodes.read!.failure = {
    code: 'tool_error',
    detail: { tool: 'read-webpage', reason: 'timeout' },
  }
  run.input = '无网址'
  expect(articleFallbackKind(run)).toBeNull()
  run.input = { source: 'manual', text: '正文', url: 'https://example.com/article' }
  expect(articleFallbackKind(run)).toBeNull()
})
