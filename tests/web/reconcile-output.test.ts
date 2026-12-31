import { describe, expect, it } from 'vitest'
import { workflowSchema } from '../../src/schema.ts'
import { checkReconcileOutput, requiredPaths } from '../../web/src/lib/reconcile-output.ts'

const required = [['text']]

describe('人工核实输出校验', () => {
  it('空字符串与非法 JSON 不可提交，合法 null 取决于输出合同与路径', () => {
    expect(checkReconcileOutput('')).toMatchObject({ ok: false, reason: 'empty' })
    expect(checkReconcileOutput('{')).toMatchObject({ ok: false, reason: 'invalid' })
    expect(checkReconcileOutput('null')).toEqual({ ok: true, value: null })
    expect(checkReconcileOutput('null', [[]])).toEqual({ ok: true, value: null })
    expect(checkReconcileOutput('null', required)).toMatchObject({ ok: false, reason: 'missing' })
  })
  it('前端仅拦截直接且确定的依赖，条件分支和多前驱留给服务端判断', () => {
    const definition = workflowSchema.parse({
      id: 'review',
      nodes: [
        { id: 'source', executor: 'agent' },
        { id: 'other', executor: 'task' },
        ...['direct', 'conditional', 'join'].map((id) => ({
          id,
          executor: 'agent',
          config: {
            bindings: [{ name: 'body', source: 'upstream', nodeId: 'source', path: [id] }],
          },
        })),
      ],
      edges: [
        { from: 'source', to: 'direct' },
        { from: 'source', to: 'conditional', when: { op: 'exists', path: ['flag'] } },
        { from: 'source', to: 'join' },
        { from: 'other', to: 'join' },
      ],
    })
    expect(requiredPaths(definition, 'source')).toEqual([['direct']])
  })
  it('字段存在时允许假值与嵌套 null', () => {
    for (const value of [false, 0, null])
      expect(checkReconcileOutput(JSON.stringify({ text: value }), required).ok).toBe(true)
  })
  it('Agent 核实至少包含非空文本及声明的 structured 字符串字段', () => {
    const source = {
      executor: 'agent',
      config: { outputFields: [{ name: 'summary', description: '总结' }] },
    }
    for (const input of [
      'null',
      '{}',
      '{"text":0}',
      '{"text":" "}',
      '{"text":"正文"}',
      '{"text":"正文","structured":{"summary":0}}',
      '{"text":"正文","structured":{"summary":"总结","extra":"x"}}',
      '{"text":"正文","structured":{"summary":"总结"},"evidence":[],"toolResults":[]}',
    ])
      expect(checkReconcileOutput(input, [], source)).toMatchObject({
        ok: false,
        reason: 'agent_output',
      })
    expect(
      checkReconcileOutput('{"text":"正文","structured":{"summary":"总结"}}', [], source),
    ).toMatchObject({ ok: true })
  })
  it('下游绑定的字段必须存在', () => {
    expect(checkReconcileOutput('{}', required)).toMatchObject({
      ok: false,
      reason: 'missing',
      message: expect.stringContaining('text'),
    })
    expect(
      checkReconcileOutput('{"text":"反证清单","structured":{"summary":"结论"}}', required),
    ).toEqual({ ok: true, value: { text: '反证清单', structured: { summary: '结论' } } })
  })
})
