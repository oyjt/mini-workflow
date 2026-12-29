import { AsyncLocalStorage } from 'node:async_hooks'
import { z } from 'zod'
import { webpageUrl } from './webpage.ts'

/** 百炼公开 Responses 扩展；只处理 web_extractor_call，不另造 Provider/Function Tool。 */
const itemSchema = z.object({
  type: z.literal('web_extractor_call'),
  id: z.string().optional(),
  status: z.string().optional(),
  goal: z.string().optional(),
  output: z.string().nullish(),
  urls: z.array(z.string()).optional(),
})
export interface ExtractedItem {
  id: string
  status: 'succeeded' | 'returned' | 'failed'
  urls: string[]
  excerpt: string
  truncated: boolean
}
export interface ExtractorScope {
  items: ExtractedItem[]
  requests: number
  invalid: boolean
  limit: number
  usage: { search: number | null; extractor: number | null }[]
}
const active = new AsyncLocalStorage<ExtractorScope>()
const supported = new WeakSet<object>()
export const registerExtractorModel = (model: object) => {
  supported.add(model)
}
export const canExtract = (model: unknown) =>
  typeof model === 'object' && model !== null && supported.has(model)
export const extractorScope = (limit: number): ExtractorScope => ({
  items: [],
  requests: 0,
  invalid: false,
  limit,
  usage: [],
})
export const withExtractor = <T>(scope: ExtractorScope, fn: () => T): T => active.run(scope, fn)
const MAX_BODY = 2_000_000
/** 按供应商真实用量字段，未知不等于零；不从 output 项数推断计费次数。 */
export function reportedToolCount(
  body: unknown,
  name: 'web_search' | 'web_extractor',
): number | null {
  const raw = z
    .object({
      tool_usage: z
        .record(z.string(), z.object({ num_requests: z.int().nonnegative() }))
        .optional(),
      usage: z
        .object({
          x_tools: z.record(z.string(), z.object({ count: z.int().nonnegative() })).optional(),
        })
        .optional(),
    })
    .safeParse(body).data
  return raw?.tool_usage?.[name]?.num_requests ?? raw?.usage?.x_tools?.[name]?.count ?? null
}
function recordCounts(body: unknown, scope: ExtractorScope, request: number) {
  scope.usage[request - 1] = {
    search: reportedToolCount(body, 'web_search'),
    extractor: reportedToolCount(body, 'web_extractor'),
  }
}
function capture(raw: unknown, scope: ExtractorScope, request: number, index: number) {
  const parsed = itemSchema.safeParse(raw)
  if (!parsed.success) {
    scope.invalid = true
    return
  }
  const item = parsed.data
  const id = 'extractor-' + request + '-' + index
  if (scope.items.some((x) => x.id === id)) return
  if (scope.items.length >= scope.limit) {
    scope.invalid = true
    return
  }
  const urls: string[] = []
  for (const url of item.urls?.length
    ? item.urls
    : item.goal && /^https?:\/\/[^\s]+$/i.test(item.goal)
      ? [item.goal]
      : []) {
    try {
      const clean = webpageUrl(url).href
      if (!urls.includes(clean)) urls.push(clean)
    } catch {
      scope.invalid = true
    }
  }
  const excerpt = item.output?.trim() ?? ''
  scope.items.push({
    id,
    status:
      excerpt && urls.length
        ? item.status === 'completed'
          ? 'succeeded'
          : item.status === undefined
            ? 'returned'
            : 'failed'
        : 'failed',
    urls: urls.slice(0, 8),
    excerpt: excerpt.slice(0, 4000),
    truncated: excerpt.length > 4000 || urls.length > 8,
  })
}
function stripItems(value: unknown, scope: ExtractorScope, request: number): unknown {
  const result = z
    .object({ output: z.array(z.unknown()) })
    .passthrough()
    .safeParse(value)
  if (!result.success) return value
  return {
    ...result.data,
    output: result.data.output.filter((item, index) => {
      if (
        item &&
        typeof item === 'object' &&
        'type' in item &&
        item.type === 'web_extractor_call'
      ) {
        capture(item, scope, request, index)
        return false
      }
      return true
    }),
  }
}
function streamFilter(body: ReadableStream<Uint8Array>, scope: ExtractorScope, request: number) {
  const decoder = new TextDecoder(),
    encoder = new TextEncoder()
  let buffer = ''
  function process(block: string, controller: TransformStreamDefaultController<Uint8Array>) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n')
    if (data.startsWith('{')) {
      let event: unknown
      try {
        event = JSON.parse(data)
      } catch {
        controller.enqueue(encoder.encode(block + '\n\n'))
        return
      }
      if (event && typeof event === 'object' && 'type' in event) {
        if (
          (event.type === 'response.output_item.added' ||
            event.type === 'response.output_item.done') &&
          'item' in event &&
          event.item &&
          typeof event.item === 'object' &&
          'type' in event.item &&
          event.item.type === 'web_extractor_call'
        ) {
          if (event.type === 'response.output_item.done')
            capture(
              event.item,
              scope,
              request,
              'output_index' in event && typeof event.output_index === 'number'
                ? event.output_index
                : scope.items.length,
            )
          return // SDK 当前不认识这一 Item；仅从官方完成事件记账，不把它伪装为其他工具。
        }
        if (event.type === 'response.completed' && 'response' in event) {
          recordCounts(event.response, scope, request)
          const filtered = stripItems(event.response, scope, request)
          const metadata = block.split(/\r?\n/).filter((line) => !line.startsWith('data:'))
          controller.enqueue(
            encoder.encode(
              [...metadata, 'data: ' + JSON.stringify({ ...event, response: filtered })].join(
                '\n',
              ) + '\n\n',
            ),
          )
          return
        }
      }
    }
    controller.enqueue(encoder.encode(block + '\n\n'))
  }
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true })
        if (buffer.length > MAX_BODY) throw Error('远程工具 SSE 单事件超限')
        let match: RegExpMatchArray | null
        while ((match = buffer.match(/\r?\n\r?\n/)) && match.index !== undefined) {
          const block = buffer.slice(0, match.index)
          buffer = buffer.slice(match.index + match[0].length)
          process(block, controller)
        }
      },
      flush(controller) {
        buffer += decoder.decode()
        if (buffer.trim()) process(buffer, controller)
      },
    }),
  )
}
async function boundedJson(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw Error('远程响应无正文')
  const decoder = new TextDecoder()
  let size = 0,
    text = ''
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.length
      if (size > MAX_BODY) throw Error('远程工具响应超限')
      text += decoder.decode(chunk.value, { stream: true })
    }
  } finally {
    await reader.cancel()
  }
  return JSON.parse(text + decoder.decode()) as unknown
}
/** SDK fetch 扩展：仅限显式授权的调用；共享 Provider 并发时 AsyncLocalStorage 隔离各节点。 */
export const extractorFetch: typeof fetch = async (input, init) => {
  const scope = active.getStore()
  if (!scope) return fetch(input, init)
  const endpoint = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
  )
  if (init?.method?.toUpperCase() !== 'POST' || !endpoint.pathname.endsWith('/responses'))
    throw Error('远程提取仅允许 Responses POST')
  if (scope.items.length >= scope.limit || scope.invalid) throw Error('远程网页提取额度已停止')
  if (typeof init?.body !== 'string') throw Error('Responses 请求体协议不支持远程提取')
  const requestSchema = z
    .object({ tools: z.array(z.object({ type: z.string() }).passthrough()) })
    .passthrough()
  const parsed = requestSchema.safeParse(JSON.parse(init.body))
  if (!parsed.success || !parsed.data.tools.some((t) => t.type === 'web_search'))
    throw Error('远程提取要求明确授权原生搜索')
  const request = ++scope.requests
  const headers = new Headers(init.headers)
  headers.delete('content-length')
  const response = await fetch(input, {
    ...init,
    headers,
    body: JSON.stringify({
      ...parsed.data,
      enable_thinking: true,
      tools: [...parsed.data.tools, { type: 'web_extractor' }],
    }),
  })
  if (!response.ok) return response
  const outHeaders = new Headers(response.headers)
  outHeaders.delete('content-length')
  outHeaders.delete('content-encoding')
  if (response.headers.get('content-type')?.includes('text/event-stream') && response.body)
    return new Response(streamFilter(response.body, scope, request), {
      status: response.status,
      headers: outHeaders,
    })
  const raw = await boundedJson(response)
  recordCounts(raw, scope, request)
  const data = stripItems(raw, scope, request)
  return new Response(JSON.stringify(data), { status: response.status, headers: outHeaders })
}
