import { z } from 'zod'
import { lookup } from 'node:dns/promises'
import {
  abortable,
  isBenchmarkAddress,
  isPublicAddress,
  MAX_TEXT,
  webpageUrl,
  readArticle,
  type ReadArticle,
} from './webpage.ts'

const base = 'https://api.deepseek.com/v1/tools/'
const MAX_RESPONSE = 1_000_000
const MAX_RESULTS = 5

export const searchInputSchema = z.strictObject({ query: z.string().trim().min(1).max(1000) })
export const fetchInputSchema = z.strictObject({ url: z.string().min(1).max(8192) })
const searchResponse = z.object({
  type: z.literal('text'),
  results: z
    .array(
      z.object({
        url: z.string().max(8192),
        title: z.string(),
        snippet: z.string(),
        summary: z.string(),
        date: z.string().nullable(),
      }),
    )
    .max(50),
})
const fetchResponse = z.object({ title: z.string(), content: z.string().min(1) })
export type WebToolsStatus = { search: boolean; fetch: 'local' | 'deepseek' }

export class WebToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WebToolError'
  }
}

async function readJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!response.headers.get('content-type')?.includes('application/json')) {
    await response.body?.cancel().catch(() => {})
    throw new WebToolError('DeepSeek 网页工具返回非 JSON 内容')
  }
  const reader = response.body?.getReader()
  if (!reader) throw new WebToolError('DeepSeek 网页工具返回空响应')
  const decoder = new TextDecoder()
  let body = '',
    bytes = 0
  try {
    for (;;) {
      signal.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > MAX_RESPONSE) throw new WebToolError('DeepSeek 网页工具返回内容超过 1 MB')
      body += decoder.decode(value, { stream: true })
    }
    body += decoder.decode()
    return JSON.parse(body)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof WebToolError) throw error
    throw new WebToolError('DeepSeek 网页工具响应解析失败')
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export function createDeepSeekWebTools(
  apiKey: string,
  transport: typeof fetch = fetch,
  resolve: (host: string) => Promise<string[]> = async (host) =>
    (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address),
) {
  async function request(path: 'search' | 'fetch', body: object, signal: AbortSignal) {
    signal.throwIfAborted()
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(25_000)])
    try {
      const response = await transport(base + path, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: deadline,
        redirect: 'error',
      })
      if (!response.ok) {
        await response.body?.cancel()
        const status = response.status
        throw new WebToolError(
          'DeepSeek ' +
            path +
            ' 请求失败（HTTP ' +
            status +
            '）' +
            (status === 402 ? '，请检查账户余额' : status === 429 ? '，请求频率受限' : ''),
        )
      }
      return await readJson(response, deadline)
    } catch (error) {
      signal.throwIfAborted()
      if (deadline.aborted) throw new WebToolError('DeepSeek 网页工具请求超时')
      if (error instanceof WebToolError) throw error
      throw new WebToolError('DeepSeek 网页工具连接失败')
    }
  }
  return {
    async search(query: string, signal: AbortSignal) {
      const input = searchInputSchema.parse({ query })
      const raw = await request(
        'search',
        { type: 'text', query: input.query, count: MAX_RESULTS, need_content: false },
        signal,
      )
      const parsed = searchResponse.safeParse(raw)
      if (!parsed.success) throw new WebToolError('DeepSeek Search 响应格式异常')
      const seen = new Set<string>()
      const results = parsed.data.results
        .flatMap((item) => {
          try {
            const url = webpageUrl(item.url).href
            if (seen.has(url)) return []
            seen.add(url)
            return [
              {
                url,
                title: item.title.slice(0, 300),
                snippet: item.snippet.slice(0, 500),
                summary: item.summary.slice(0, 1600),
                date: item.date?.slice(0, 40) ?? null,
              },
            ]
          } catch {
            return []
          }
        })
        .slice(0, MAX_RESULTS)
      return { provider: 'deepseek' as const, query: input.query, results }
    },
    async fetch(input: string, signal: AbortSignal) {
      const url = webpageUrl(input)
      // 远程服务不会访问宿主网络。即便如此，拒绝本地 DNS 的实际内网目标。
      // 仅允许公网或完全由 Fake-IP 答案构成的域名交给显式配置的远程服务；
      // Fake-IP 本身永不作为目标 IP 连接，且 URL 私网字面量已在上面拒绝。
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(25_000)])
      const addresses = await abortable(
        resolve(url.hostname.replace(/^\[|\]$/g, '')),
        deadline,
      ).catch(() => {
        signal.throwIfAborted()
        if (deadline.aborted) throw new WebToolError('网页域名解析超时')
        throw new WebToolError('网页域名解析失败')
      })
      deadline.throwIfAborted()
      if (
        !addresses.length ||
        !(addresses.every(isPublicAddress) || addresses.every(isBenchmarkAddress))
      )
        throw new WebToolError('不允许读取本机、内网或保留 IP 地址')
      const raw = await request('fetch', { url: url.href }, deadline)
      const parsed = fetchResponse.safeParse(raw)
      if (!parsed.success || !parsed.data.content.trim())
        throw new WebToolError('DeepSeek Fetch 响应格式异常或正文为空')
      const { title, content } = parsed.data
      return {
        url: url.href,
        title: title.slice(0, 300),
        text: content.slice(0, MAX_TEXT),
        truncated: content.length > MAX_TEXT,
        provider: 'deepseek' as const,
      }
    },
  }
}
type Search = ReturnType<typeof createDeepSeekWebTools>['search']
export type WebTools = { status: WebToolsStatus; reader: ReadArticle; search?: Search }

/** 远程读取须显式指定；搜索密钥仅用于固定官方地址，不复用模型 Provider 的密钥或 URL。 */
export function configuredWebTools(env = process.env): WebTools {
  const apiKey = env.DEEPSEEK_WEB_API_KEY?.trim()
  const provider = env.AI_WEB_FETCH_PROVIDER?.trim() || 'local'
  if (provider !== 'local' && provider !== 'deepseek')
    throw Error('AI_WEB_FETCH_PROVIDER 仅支持 local 或 deepseek')
  if (provider === 'deepseek' && !apiKey)
    throw Error('DeepSeek Fetch 需要设置 DEEPSEEK_WEB_API_KEY')
  const remote = apiKey ? createDeepSeekWebTools(apiKey) : undefined
  return {
    status: { search: Boolean(remote), fetch: provider },
    reader: provider === 'deepseek' ? remote!.fetch : readArticle,
    ...(remote ? { search: remote.search } : {}),
  }
}
