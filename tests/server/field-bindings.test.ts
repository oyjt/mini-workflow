import { it, expect } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { executeAgent } from '../../server/ai.ts'
import { loadLocalSkill, listLocalSkills } from '../../server/local-skills.ts'
import { validateDocument, emptyDocument, defaultNode } from '../../studio/document.ts'
import { agentConfigSchema } from '../../studio/agent.ts'
const response = (text: string) =>
  new MockLanguageModelV4({
    doGenerate: [
      {
        content: [{ type: 'text', text }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 2, noCache: 2, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 3, text: 3, reasoning: undefined },
        },
        warnings: [],
      },
    ],
  })
const input = {
  runId: 'r',
  nodeId: 'agent',
  attempt: 1,
  idempotencyKey: 'r:agent',
  input: { topic: 'hello', private: 'not passed' },
  upstream: { a: { text: 'value' } },
  signal: new AbortController().signal,
}
const config = agentConfigSchema.parse({
  bindings: [
    { name: 'topic', source: 'input', path: ['topic'] },
    { name: 'result', source: 'upstream', nodeId: 'a', path: ['text'] },
  ],
  outputFields: [{ name: 'summary', description: '总结' }],
  maxOutputTokens: 512,
})
it('字段绑定只传指定数据，SDK 严格结构化输出保存字段，错误不通过', async () => {
  const model = response('{"summary":"完成"}')
  const result = await executeAgent(model, { ...input, config })
  expect(result.structured).toEqual({ summary: '完成' })
  expect(JSON.stringify(model.doGenerateCalls[0])).toContain('hello')
  expect(JSON.stringify(model.doGenerateCalls[0])).not.toContain('not passed')
  expect(model.doGenerateCalls[0]?.maxOutputTokens).toBe(512)
  await expect(
    executeAgent(response('{"wrong":true}'), { ...input, config }),
  ).rejects.toMatchObject({ failure: { code: 'invalid_output' } })
  await expect(
    executeAgent(response('{"summary":"x"}'), { ...input, upstream: {}, config }),
  ).rejects.toMatchObject({ failure: { code: 'input_error' } })
})
it('变量静态检查只允许直接依赖和已知结构化字段', () => {
  const doc = emptyDocument('bindings')
  doc.definition.nodes.push({ ...defaultNode('agent', 'agent'), config })
  doc.layout.nodes.agent = { x: 200, y: 0 }
  doc.meta.agent = { title: 'Agent', type: 'agent' }
  expect(() => validateDocument(doc)).toThrow(/直接上游/)
  expect(() =>
    agentConfigSchema.parse({
      bindings: [{ name: 'bad', source: 'input', path: ['constructor'] }],
    }),
  ).toThrow()
})
it('本地 Markdown allowlist 不读取 symlink 或越界标识符', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mw-skill-')),
    old = process.env.AI_SKILLS_DIR
  try {
    process.env.AI_SKILLS_DIR = dir
    writeFileSync(join(dir, 'skill.md'), '本地技能')
    symlinkSync(join(dir, 'skill.md'), join(dir, 'alias.md'))
    expect(listLocalSkills()).toEqual(['skill'])
    expect(loadLocalSkill('skill')).toBe('本地技能')
    expect(() => loadLocalSkill('alias')).toThrow()
    expect(() => loadLocalSkill('../skill')).toThrow()
  } finally {
    if (old === undefined) delete process.env.AI_SKILLS_DIR
    else process.env.AI_SKILLS_DIR = old
    rmSync(dir, { recursive: true, force: true })
  }
})

it('模型报告 length 即使非空也不能当作成功；验收兼容解析同样不能通过', async () => {
  const { executeVerify } = await import('../../server/verify.ts')
  const length = (text: string) =>
    new MockLanguageModelV4({
      doGenerate: [
        {
          content: [{ type: 'text', text }],
          finishReason: { unified: 'length', raw: 'length' },
          usage: {
            inputTokens: { total: 2, noCache: 2, cacheRead: undefined, cacheWrite: undefined },
            outputTokens: { total: 3, text: 3, reasoning: undefined },
          },
          warnings: [],
        },
      ],
    })
  await expect(
    executeAgent(length('未完成片段'), { ...input, config: { prompt: '任务' } }),
  ).rejects.toMatchObject({
    message: expect.stringContaining('长度限制'),
    failure: {
      code: 'invalid_output',
      detail: { usage: { totalTokens: 5 }, finishReason: 'length', maxOutputTokens: 32768 },
    },
  })
  const verdict = { checks: [{ criterionId: 0, passed: true, evidence: 'value', reason: '通过' }] }
  for (const text of [
    JSON.stringify(verdict),
    'Markdown\n```json\n' + JSON.stringify(verdict) + '\n```',
  ])
    await expect(
      executeVerify({ ...input, config: { mode: 'judge', criteria: ['存在依据'] } }, length(text)),
    ).rejects.toMatchObject({
      message: expect.stringContaining('长度限制'),
      failure: {
        code: 'invalid_output',
        detail: { finishReason: 'length', maxOutputTokens: 32768 },
      },
    })
  const structured = length('{"value":')
  await expect(
    executeAgent(structured, {
      ...input,
      config: {
        prompt: '任务',
        outputFields: [{ name: 'value', description: '结果' }],
        maxOutputTokens: 65536,
      },
    }),
  ).rejects.toMatchObject({
    message: expect.stringContaining('长度限制'),
    failure: { code: 'invalid_output', detail: { finishReason: 'length', maxOutputTokens: 65536 } },
  })
})
it('Agent 无结构化字段配置时拒绝引用 structured', () => {
  const doc = emptyDocument('knownfields')
  doc.definition.nodes.push(defaultNode('agent', 'a'), {
    ...defaultNode('agent', 'b'),
    config: {
      bindings: [{ name: 'result', source: 'upstream', nodeId: 'a', path: ['structured'] }],
    },
  })
  for (const id of ['a', 'b']) {
    doc.meta[id] = { type: 'agent', title: id }
    doc.layout.nodes[id] = { x: 200, y: 0 }
  }
  doc.definition.edges = [
    { from: 'start', to: 'a' },
    { from: 'a', to: 'b' },
    { from: 'b', to: 'end' },
  ]
  expect(() => validateDocument(doc)).toThrow(/未知结构化输出字段/)
})

it('Judge 完整证据超过 120,000 字符拒绝；不截断、无模型调用或静默重试', async () => {
  const { executeVerify } = await import('../../server/verify.ts')
  const model = response('不应调用')
  await expect(
    executeVerify(
      {
        ...input,
        input: { task: '保留要求' },
        upstream: { a: { text: '证据'.repeat(60000) } },
        config: { mode: 'judge', source: 'a', criteria: ['原始证据完整'] },
      },
      model,
    ),
  ).rejects.toMatchObject({
    message: expect.stringContaining('120,000'),
    failure: { code: 'input_error' },
  })
  expect(model.doGenerateCalls).toHaveLength(0)
})
