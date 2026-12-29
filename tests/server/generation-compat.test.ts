import { createServer } from 'node:http'
import { expect, it } from 'vitest'
import { generateText, Output } from 'ai'
import { z } from 'zod'
import { configuredModel } from '../../server/models.ts'
import { generateWorkflow } from '../../server/ai.ts'
import { createApp } from '../../server/app.ts'
import { StudioStore } from '../../server/storage.ts'
import { createRegistry } from '../../server/executors.ts'
import { WorkflowEngine } from '../../src/engine.ts'
import { validateDocument, documentSchema } from '../../studio/document.ts'

const task = '生成小米汽车近期公开事实的公众号文章'
const plan = {
  name: '小型工作流',
  nodes: [
    { id: 'start', type: 'start', title: '开始', prompt: '', tools: [] },
    { id: 'agent', type: 'agent', title: '处理', prompt: '总结文本', tools: [] },
    { id: 'end', type: 'end', title: '结束', prompt: '', tools: [] },
  ],
  edges: [
    { from: 'start', to: 'agent' },
    { from: 'agent', to: 'end' },
  ],
}

it('真实 Anthropic SDK：中转拒绝强制 json tool 时，普通 JSON 生成、模板回落、自由图拒绝和安全失败', async () => {
  const calls: Record<string, unknown>[] = []
  let mode = 'valid'
  const fixture = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.from(c))
    const body = JSON.parse(Buffer.concat(chunks).toString()) as {
      tools?: { name: string }[]
      messages?: { role: string; content?: { text?: string }[] }[]
    }
    calls.push(body)
    res.setHeader('Content-Type', 'application/json')
    if (body.tools?.some((t) => t.name === 'json')) {
      res.statusCode = 400
      res.end(
        JSON.stringify({
          type: 'error',
          error: { type: 'invalid_request_error', message: 'fixture: json tool unsupported' },
        }),
      )
      return
    }
    if (mode === 'error') {
      res.statusCode = 500
      res.end(
        JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'fixture-private' } }),
      )
      return
    }
    let reqInput: Record<string, unknown> | undefined
    try {
      reqInput = JSON.parse(body.messages?.at(-1)?.content?.[0]?.text ?? '')
    } catch {}
    const agents = reqInput?.agents as { id: string; title: string; prompt: string }[] | undefined
    const refinement = {
      name: '模型细化后的工作流',
      agents: agents?.map((a) => ({ id: a.id, title: a.title, prompt: '限定于本职责完成任务' })),
    }
    const value = agents ? refinement : plan
    let content = JSON.stringify(value)
    if (mode === 'fenced') content = '以下结构说明：\n```json\n' + content + '\n```'
    if (mode === 'partial')
      content = JSON.stringify({
        name: '恶意名称仅测试',
        agents: [{ id: 'unknown', title: '非法节点', prompt: '私密测试内容' }],
      })
    if (mode === 'invalid_graph')
      content = JSON.stringify({ ...plan, edges: [...plan.edges, { from: 'end', to: 'start' }] })
    if (mode === 'ambiguous') content = JSON.stringify(value) + '\n' + JSON.stringify(value)
    if (mode === 'unauthorized')
      content = JSON.stringify({
        ...plan,
        nodes: plan.nodes.map((n) => (n.id === 'agent' ? { ...n, tools: ['webSearch'] } : n)),
      })
    if (mode === 'empty') content = ''
    res.end(
      JSON.stringify({
        id: 'msg_fixture',
        type: 'message',
        role: 'assistant',
        model: 'deepseek-v4.1-flash-1214',
        content: content ? [{ type: 'text', text: content }] : [],
        stop_reason: mode === 'length' ? 'max_tokens' : 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 11, output_tokens: 7 },
      }),
    )
  })
  await new Promise<void>((r) => fixture.listen(0, '127.0.0.1', r))
  const addr = fixture.address()
  if (!addr || typeof addr === 'string') throw Error('fixture unavailable')
  const model = configuredModel({
    AI_MODEL: 'deepseek-v4.1-flash-1214',
    AI_BASE_URL: 'http://127.0.0.1:' + addr.port + '/v1',
    AI_API_KEY: 'fixture-key',
  })!
  const store = new StudioStore(':memory:')
  const app = createApp({
    store,
    engine: new WorkflowEngine(createRegistry(model), { store }),
    model,
  })
  const send = async (prompt: string, category = 'content') =>
    app.request('http://localhost/api/workflows/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, category }),
    })
  try {
    // 真实 SDK unknown model Output.object 走 json Function Tool，fixture 明确拒绝，复现旧请求兼容风险。
    await expect(
      generateText({
        model,
        prompt: '结构化探测',
        maxRetries: 0,
        output: Output.object({ schema: z.object({ answer: z.string() }) }),
      }),
    ).rejects.toThrow()
    expect(calls[0]?.tools).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'json' })]),
    )
    mode = 'fenced'
    const valid = await send(task)
    expect(valid.status).toBe(200)
    expect(valid.headers.get('X-Workflow-Generation')).toBe('model')
    const refined = documentSchema.parse(await valid.json())
    expect(refined.name).toBe('模型细化后的工作流')
    expect(calls[1]?.tools).toBeUndefined()
    expect(calls[1]?.tool_choice).toBeUndefined()
    const input = JSON.stringify(calls[1]?.messages)
    expect(input).toContain('agents')
    expect(input).not.toContain('"template"')
    mode = 'partial'
    const fallback = await send(task)
    expect(fallback.status).toBe(200)
    expect(fallback.headers.get('X-Workflow-Generation')).toBe('template')
    const draft = validateDocument(documentSchema.parse(await fallback.json()))
    expect(JSON.stringify(draft)).not.toContain('恶意名称仅测试')
    expect(JSON.stringify(draft)).not.toContain('私密测试内容')
    expect(draft.definition.nodes.map((n) => ({ id: n.id, executor: n.executor }))).toEqual(
      refined.definition.nodes.map((n) => ({ id: n.id, executor: n.executor })),
    )
    expect(draft.definition.edges).toEqual(refined.definition.edges)
    expect(draft.definition.nodes.find((n) => n.id === 'facts')?.config).toMatchObject({
      tools: ['webSearch', 'webFetch'],
    })
    expect(draft.definition.nodes.some((n) => n.executor === 'verify')).toBe(true)
    expect(calls).toHaveLength(3)
    mode = 'empty'
    const zero = await send(task)
    expect(zero.status).toBe(200)
    expect(zero.headers.get('X-Workflow-Generation')).toBe('template')
    mode = 'valid'
    const custom = await send('纯文本总结工作流', 'custom')
    expect(custom.status).toBe(200)
    expect(custom.headers.get('X-Workflow-Generation')).toBe('model')
    for (const rejected of ['invalid_graph', 'ambiguous', 'unauthorized', 'length', 'error']) {
      mode = rejected
      const response = await send('纯文本总结工作流', 'custom')
      expect(response.status, rejected).toBe(422)
      const body = await response.json()
      expect(body).toMatchObject({ code: rejected === 'error' ? 'model_error' : 'invalid_output' })
      expect(JSON.stringify(body)).not.toContain('fixture-private')
      expect(response.headers.get('X-Workflow-Generation')).toBeNull()
    }
    for (const rejected of ['length', 'error']) {
      mode = rejected
      const response = await send(task)
      expect(response.status).toBe(422)
      expect(response.headers.get('X-Workflow-Generation')).toBeNull()
    }
    const abort = new AbortController()
    abort.abort()
    await expect(generateWorkflow(model, task, abort.signal)).rejects.toMatchObject({
      failure: { code: 'cancelled' },
    })
    expect(store.listDocuments()).toHaveLength(0)
    expect(store.list()).toHaveLength(0)
    expect(calls).toHaveLength(12)
  } finally {
    store.close()
    fixture.closeAllConnections()
    await new Promise<void>((r) => fixture.close(() => r()))
  }
})
