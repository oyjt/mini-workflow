import { it, expect } from 'vitest'
import { streamText } from 'ai'
import { createServer } from 'node:http'
import { configuredModel, reasoningOptions } from '../../server/models.ts'

it('真实 SDK Responses SSE：两段文本、完成用量及主动取消', async () => {
  let closed = false
  const bodies: Record<string, unknown>[] = []
  const fixture = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
    bodies.push(body)
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    const emit = (event: object) => res.write('data: ' + JSON.stringify(event) + '\n\n')
    emit({
      type: 'response.created',
      response: { id: 'resp_stream', created_at: 1, model: 'fixture-model' },
    })
    emit({
      type: 'response.output_item.added',
      output_index: 0,
      item: { type: 'message', id: 'msg_stream' },
    })
    emit({
      type: 'response.output_text.delta',
      item_id: 'msg_stream',
      output_index: 0,
      content_index: 0,
      delta: '第一段',
    })
    if (JSON.stringify(body.input).includes('取消')) {
      res.on('close', () => {
        closed = true
      })
      return
    }
    emit({
      type: 'response.output_text.delta',
      item_id: 'msg_stream',
      output_index: 0,
      content_index: 0,
      delta: '第二段',
    })
    emit({
      type: 'response.output_item.done',
      output_index: 0,
      item: { type: 'message', id: 'msg_stream' },
    })
    emit({
      type: 'response.completed',
      response: { usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 } },
    })
    res.end()
  })
  await new Promise<void>((resolve) => fixture.listen(0, '127.0.0.1', resolve))
  try {
    const address = fixture.address()
    if (!address || typeof address === 'string') throw Error('fixture')
    const model = configuredModel({
      AI_MODEL: 'fixture-model',
      AI_BASE_URL: 'http://127.0.0.1:' + address.port + '/v1',
      AI_API_KEY: 'fixture-key',
    })!
    const result = streamText({ model, prompt: '流式文字', maxRetries: 0, ...reasoningOptions() })
    const deltas: string[] = []
    for await (const part of result.textStream) deltas.push(part)
    expect(deltas).toEqual(['第一段', '第二段'])
    expect(await result.totalUsage).toMatchObject({
      inputTokens: 5,
      outputTokens: 3,
      totalTokens: 8,
    })
    expect(bodies[0]).toMatchObject({ stream: true, store: false })
    const controller = new AbortController()
    const cancelled = streamText({
      model,
      prompt: '取消',
      maxRetries: 0,
      abortSignal: controller.signal,
      ...reasoningOptions(),
    })
    try {
      for await (const part of cancelled.textStream) {
        expect(part).toBe('第一段')
        controller.abort()
      }
    } catch {}
    expect(controller.signal.aborted).toBe(true)
    for (let i = 0; i < 30 && !closed; i++) await new Promise((r) => setTimeout(r, 10))
    expect(closed).toBe(true)
  } finally {
    fixture.closeAllConnections()
    await new Promise<void>((resolve) => fixture.close(() => resolve()))
  }
})
