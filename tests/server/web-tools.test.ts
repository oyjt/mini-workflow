import { describe, it, expect } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { buildBuiltinDocument, executeAgent } from '../../server/ai.ts'
import { canRequestNativeSearch, defaultNativeSearch } from '../../server/models.ts'
import { isPublicAddress, validatePublicAddresses, webpageUrl } from '../../server/webpage.ts'
import { agentConfigSchema } from '../../studio/agent.ts'

describe('模型原生搜索与本地网页安全', () => {
  it('本地读取仍拒绝私有、保留及 Fake-IP 地址', () => {
    expect(isPublicAddress('198.18.1.83')).toBe(false)
    expect(isPublicAddress('2001:2::151')).toBe(false)
    expect(() => validatePublicAddresses(['198.18.1.83', '2001:2::151'])).toThrow(/Fake-IP/)
    for (const url of [
      'http://198.18.1.83',
      'http://[2001:2::151]',
      'http://[::ffff:127.0.0.1]',
      'http://0x7f000001',
      'http://metadata.google.internal',
      'http://x.localhost',
      'http://a.home.arpa',
      'https://a:b@example.com',
      'https://example.com:444',
    ]) {
      expect(() => webpageUrl(url)).toThrow()
    }
  })

  it('只对兼容连接透传参数，研究模板与 Reviewer 权限保持一致', () => {
    const deepseek = new MockLanguageModelV4({
      provider: 'mini-workflow.chat',
      modelId: 'deepseek-v4.1-flash-1214',
    })
    const other = new MockLanguageModelV4({ provider: 'mini-workflow.chat', modelId: 'other' })
    expect(canRequestNativeSearch(deepseek)).toBe(true)
    expect(defaultNativeSearch(deepseek)).toBe(true)
    expect(canRequestNativeSearch(other)).toBe(true)
    expect(defaultNativeSearch(other)).toBe(false)
    expect(canRequestNativeSearch('deepseek/deepseek-v4')).toBe(false)
    expect(agentConfigSchema.safeParse({ role: 'reviewer', allowWebSearch: true }).success).toBe(
      false,
    )
    for (const enabled of [false, true]) {
      const doc = buildBuiltinDocument('research', enabled)
      expect(
        agentConfigSchema.parse(doc.definition.nodes.find((n) => n.id === 'facts')!.config)
          .allowWebSearch,
      ).toBe(enabled)
      expect(
        agentConfigSchema.parse(doc.definition.nodes.find((n) => n.id === 'risk')!.config)
          .allowWebSearch,
      ).toBe(false)
    }
  })

  it('未知模型连接拒绝联网；不会假装执行或尝试独立搜索', async () => {
    const model = new MockLanguageModelV4()
    await expect(
      executeAgent(model, {
        runId: 'run',
        nodeId: 'agent',
        attempt: 1,
        idempotencyKey: 'run:agent',
        input: '公开主题',
        upstream: {},
        config: { prompt: '联网研究', allowWebSearch: true },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/原生联网参数/)
    expect(model.doGenerateCalls).toHaveLength(0)
  })
})
