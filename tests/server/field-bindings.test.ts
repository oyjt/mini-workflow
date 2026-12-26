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
